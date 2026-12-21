import { eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import {
	contactDetails,
	contacts,
	conversationLabels,
	conversationNotes,
	domainDeliverability,
	domains,
	domainTrackingHosts,
	folders,
	followUps,
	mailboxAccess,
	mailboxAliases,
	mailboxes,
	mailboxPromotionSettings,
	mailboxSenderPreferences,
	messageAttachments,
	messageOpens,
	messages,
	messageTracking,
	routingRules,
	sharedAttachmentLinks,
	users,
} from "@/db/schema";
import { safeDomainBackupSlug } from "./google-drive";

const IN_CHUNK = 90;

function chunk<T>(items: T[], size = IN_CHUNK): T[][] {
	const result: T[][] = [];
	for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
	return result;
}

async function selectIn<T>(ids: string[], run: (batch: string[]) => Promise<T[]>): Promise<T[]> {
	if (!ids.length) return [];
	const rows: T[] = [];
	for (const batch of chunk(ids)) rows.push(...(await run(batch)));
	return rows;
}

export function createDomainBackupFilename(hostname: string, date = new Date()): string {
	const stamp = date.toISOString().replace(/[:.]/g, "-");
	return `lbkmail-domain-${safeDomainBackupSlug(hostname)}-${stamp}.json`;
}

/**
 * Exports all mail, mailbox, routing, domain metadata and non-secret user/contact records
 * belonging exclusively to `domainId` into a portable JSON payload.
 */
export async function exportDomainBackupBytes(env: AppEnv, domainId: string): Promise<{ hostname: string; bytes: Uint8Array }> {
	const db = getDb(env);
	const [domain] = await db.select().from(domains).where(eq(domains.id, domainId)).limit(1);
	if (!domain) throw new Error("Domain not found");

	const hostnameLower = domain.hostname.trim().toLowerCase();
	const [
		trackingHosts,
		deliverability,
		domainMailboxes,
		aliases,
		rules,
		allUsers,
	] = await Promise.all([
		db.select().from(domainTrackingHosts).where(eq(domainTrackingHosts.domainId, domainId)),
		db.select().from(domainDeliverability).where(eq(domainDeliverability.domainId, domainId)),
		db.select().from(mailboxes).where(eq(mailboxes.domainId, domainId)),
		db.select().from(mailboxAliases).where(eq(mailboxAliases.domainId, domainId)),
		db.select().from(routingRules).where(eq(routingRules.domainId, domainId)),
		db.select({
			id: users.id,
			email: users.email,
			name: users.name,
			role: users.role,
			disabled: users.disabled,
			timeZone: users.timeZone,
			storagePlan: users.storagePlan,
			storageLimitBytes: users.storageLimitBytes,
			calendarEnabled: users.calendarEnabled,
			driveEnabled: users.driveEnabled,
			createdAt: users.createdAt,
		}).from(users),
	]);

	const mailboxIds = domainMailboxes.map((row) => row.id);
	const domainSuffix = `@${hostnameLower}`;
	const domainUsers = allUsers.filter((user) => user.email.trim().toLowerCase().endsWith(domainSuffix));
	const domainUserIds = domainUsers.map((user) => user.id);

	const [
		accessRows,
		folderRows,
		labelRows,
		promotionRows,
		senderPrefRows,
		noteRows,
		messageRows,
		contactRows,
	] = await Promise.all([
		selectIn(mailboxIds, (batch) => db.select().from(mailboxAccess).where(inArray(mailboxAccess.mailboxId, batch))),
		selectIn(mailboxIds, (batch) => db.select().from(folders).where(inArray(folders.mailboxId, batch))),
		selectIn(mailboxIds, (batch) => db.select().from(conversationLabels).where(inArray(conversationLabels.mailboxId, batch))),
		selectIn(mailboxIds, (batch) => db.select().from(mailboxPromotionSettings).where(inArray(mailboxPromotionSettings.mailboxId, batch))),
		selectIn(mailboxIds, (batch) => db.select().from(mailboxSenderPreferences).where(inArray(mailboxSenderPreferences.mailboxId, batch))),
		selectIn(mailboxIds, (batch) => db.select().from(conversationNotes).where(inArray(conversationNotes.mailboxId, batch))),
		selectIn(mailboxIds, (batch) => db.select().from(messages).where(inArray(messages.mailboxId, batch))),
		selectIn(domainUserIds, (batch) => db.select().from(contacts).where(inArray(contacts.userId, batch))),
	]);

	const messageIds = messageRows.map((row) => row.id);
	const contactIds = contactRows.map((row) => row.id);

	const [
		attachmentRows,
		followUpRows,
		trackingRows,
		contactDetailRows,
	] = await Promise.all([
		selectIn(messageIds, (batch) => db.select().from(messageAttachments).where(inArray(messageAttachments.messageId, batch))),
		selectIn(messageIds, (batch) => db.select().from(followUps).where(inArray(followUps.messageId, batch))),
		selectIn(messageIds, (batch) => db.select().from(messageTracking).where(inArray(messageTracking.messageId, batch))),
		selectIn(contactIds, (batch) => db.select().from(contactDetails).where(inArray(contactDetails.contactId, batch))),
	]);

	const attachmentIds = attachmentRows.map((row) => row.id);
	const trackingTokens = trackingRows.map((row) => row.token);

	const [sharedLinks, openRows] = await Promise.all([
		selectIn(attachmentIds, (batch) => db.select().from(sharedAttachmentLinks).where(inArray(sharedAttachmentLinks.attachmentId, batch))),
		selectIn(trackingTokens, (batch) => db.select().from(messageOpens).where(inArray(messageOpens.token, batch))),
	]);

	const doc = {
		format: "lbkmail-domain-backup",
		version: 1,
		createdAt: new Date().toISOString(),
		domain: { id: domain.id, hostname: domain.hostname },
		tables: {
			domains: [domain],
			domain_tracking_hosts: trackingHosts,
			domain_deliverability: deliverability,
			users: domainUsers,
			mailboxes: domainMailboxes,
			mailbox_aliases: aliases,
			mailbox_access: accessRows,
			routing_rules: rules,
			folders: folderRows,
			conversation_labels: labelRows,
			mailbox_promotion_settings: promotionRows,
			mailbox_sender_preferences: senderPrefRows,
			messages: messageRows,
			message_attachments: attachmentRows,
			shared_attachment_links: sharedLinks,
			conversation_notes: noteRows,
			follow_ups: followUpRows,
			message_tracking: trackingRows,
			message_opens: openRows,
			contacts: contactRows,
			contact_details: contactDetailRows,
		},
	};

	return {
		hostname: domain.hostname,
		bytes: new TextEncoder().encode(JSON.stringify(doc)),
	};
}
