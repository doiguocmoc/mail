import { EXTERNAL_ZONE_ID } from "@/lib/domains/external";
import { eq, and, ne, inArray, or } from "drizzle-orm";
import { getDb } from "@/db";
import { domains, mailboxes, users } from "@/db/schema";
import { ensureMailboxDomainRouting } from "@/lib/mailboxes/domain-addresses";
import { newId } from "@/lib/ids";
import { isManualZone, provisionDomain } from "@/lib/domains/provision";
import { getManualDomainDns } from "@/lib/domains/manual-dns";
import { getPlatformMailer } from "@/lib/domains/platform";
import { rollbackDomainProvisioning } from "@/lib/domains/rollback";
import type { DnsRecord, DomainProvisioningChanges } from "@/lib/domains/types";
import { assertNoRelatedDomain } from "@/lib/domains/adopt-zone";
import { normalizeHostname } from "@/lib/domains/utils";
import { normalizeStoragePlan, type StoragePlan } from "@/lib/plans";
import { DEFAULT_DOMAIN_MAX_MAILBOXES, normalizeMaxMailboxes } from "@/lib/domains/email-limit";
import { createAuditLog } from "@/lib/mailboxes/audit";
import { assertDomainRemovable, assertMxChangeAllowed, ForceDeleteConfirmError, forceCleanupMtaSts, type ForceCleanup, republishMtaStsAfterMxChange } from "@/lib/deliverability/mta-sts-guard";

export type DomainDnsView = {
	routing: { records: DnsRecord[]; missing: DnsRecord[]; status?: string };
	sending: DnsRecord[];
	sendingEnabled: boolean;
	dkimSelector?: string;
	sendingSubdomain?: { name: string; tag: string };
};

export async function listUserDomains(env: AppEnv, userIds: string | string[]) {
	const db = getDb(env);
	const ids = Array.isArray(userIds) ? userIds : [userIds];
	return db.select().from(domains).where(and(ids.length === 1 ? eq(domains.userId, ids[0]) : inArray(domains.userId, ids), ne(domains.zoneId, EXTERNAL_ZONE_ID)));
}

export async function addDomainForUser(
	env: AppEnv,
	userId: string,
	hostname: string,
	options?: { enableRouting?: boolean; enableSending?: boolean; replaceMxRecords?: boolean; skipDns?: boolean; receivingProvider?: string; sendingProvider?: string; storagePlan?: StoragePlan; maxMailboxes?: number | null },
): Promise<{
	domain: typeof domains.$inferSelect;
	dns: DomainDnsView;
	changes: DomainProvisioningChanges;
}> {
	const db = getDb(env);
	const normalizedHostname = normalizeHostname(hostname);
	const [claimedHostname] = await db.select({ id: domains.id, userId: domains.userId }).from(domains).where(eq(domains.hostname, normalizedHostname)).limit(1);
	if (claimedHostname && claimedHostname.userId !== userId) {
		throw new Error("Domain is already registered");
	}
	if (claimedHostname) await assertMxChangeAllowed(env, claimedHostname);
	else await assertNoRelatedDomain(db, userId, normalizedHostname);

	const skipDns = options?.skipDns === true;
	const platformMailer = getPlatformMailer(env);
	const receivingProvider = skipDns ? "none" : (options?.receivingProvider ?? "smtp");
	const defaultSending = platformMailer === "smtp" ? "smtp" : "none";
	const requestedSending = skipDns ? "none" : (options?.sendingProvider ?? (options?.enableSending === false ? "none" : defaultSending));
	const provisioned = await provisionDomain(env, hostname, {
		...options,
		enableSending: false,
		enableRouting: !skipDns,
	});
	let insertedDomainId: string | null = null;
	let domain: typeof domains.$inferSelect;

	try {
		const [existing] = await db.select().from(domains).where(eq(domains.hostname, provisioned.hostname)).limit(1);
		if (existing && existing.userId !== userId) {
			throw new Error("Domain is already registered");
		}

		const domainId = existing?.id ?? newId("dom");
		const values = {
			id: domainId,
			userId,
			hostname: provisioned.hostname,
			zoneId: provisioned.zone.id,
			status: !skipDns ? ("active" as const) : ("pending" as const),
			receivingProvider,
			routingStatus: provisioned.routingStatus ?? null,
			sendingSubdomainTag: null,
			sendingRequested: false,
			...(skipDns ? { sendingProvider: "none" as const } : options?.sendingProvider ? { sendingProvider: options.sendingProvider } : existing && existing.sendingProvider !== "none" ? {} : { sendingProvider: requestedSending }),
			sendingEnabled: false,
			routingEnabled: skipDns ? false : provisioned.routingEnabled,
			dnsSkipped: skipDns,
			...(existing && options?.storagePlan === undefined ? {} : { storagePlan: normalizeStoragePlan(options?.storagePlan) }),
			...(existing && options?.maxMailboxes === undefined
				? {}
				: { maxMailboxes: options?.maxMailboxes === undefined ? DEFAULT_DOMAIN_MAX_MAILBOXES : normalizeMaxMailboxes(options.maxMailboxes) }),
		};

		if (existing) {
			await db.update(domains).set(values).where(eq(domains.id, domainId));
		} else {
			await db.insert(domains).values(values);
			insertedDomainId = domainId;
		}

		const aliasMailboxes = await db
			.select({ id: mailboxes.id, domainId: mailboxes.domainId, localPart: mailboxes.localPart, useAllDomains: mailboxes.useAllDomains })
			.from(mailboxes)
			.innerJoin(domains, eq(mailboxes.domainId, domains.id))
			.where(and(eq(domains.userId, userId), eq(mailboxes.useAllDomains, true)));
		const routingResults = await Promise.allSettled(
			aliasMailboxes.map((mailbox) => ensureMailboxDomainRouting(env, db, mailbox)),
		);
		for (const result of routingResults) {
			if (result.status === "rejected") console.warn("ensureMailboxDomainRouting", result.reason);
		}

		const [row] = await db.select().from(domains).where(eq(domains.id, domainId)).limit(1);
		domain = row!;
	} catch (err) {
		await rollbackDomainProvisioning(env, provisioned.changes);
		if (insertedDomainId) {
			try {
				await db.delete(domains).where(eq(domains.id, insertedDomainId));
			} catch (cleanupError) {
				console.warn("addDomainForUser: failed to remove partial domain row", cleanupError);
			}
		}
		throw err;
	}

	if (claimedHostname) await republishMtaStsAfterMxChange(env, domain);

	let dns: DomainDnsView;
	try {
		dns = await getDomainDns(env, domain);
	} catch (error) {
		console.warn("addDomainForUser: failed to read DNS status after provisioning", error);
		dns = {
			routing: { records: [], missing: [], status: provisioned.routingStatus },
			sending: [],
			sendingEnabled: provisioned.sendingEnabled,
		};
	}
	return { domain, dns, changes: provisioned.changes };
}

export async function getDomainDns(
	env: AppEnv,
	domain: typeof domains.$inferSelect,
): Promise<DomainDnsView> {
	return getManualDomainDns(env, domain.hostname, domain.webmailHostname);
}

export async function removeDomainForUser(
	env: AppEnv,
	userId: string,
	domainId: string,
	force?: { confirm: unknown },
): Promise<ForceCleanup> {
	const db = getDb(env);
	const [domain] = await db
		.select()
		.from(domains)
		.where(and(eq(domains.id, domainId), eq(domains.userId, userId)))
		.limit(1);
	if (!domain) throw new Error("Domain not found");
	let cleanup: ForceCleanup = { leftovers: [], cachedUntil: null };
	if (force) {
		if (typeof force.confirm !== "string" || force.confirm.trim().toLowerCase() !== domain.hostname) {
			throw new ForceDeleteConfirmError(`Type the domain name (${domain.hostname}) to confirm the forced delete`);
		}
		cleanup = await forceCleanupMtaSts(env, domain);
		await createAuditLog(env, { actorUserId: userId, action: "domain.force_delete", metadata: { hostname: domain.hostname, leftovers: cleanup.leftovers.map((record) => record.name), cachedUntil: cleanup.cachedUntil } });
	} else {
		await assertDomainRemovable(env, domain);
	}

	await db.delete(domains).where(eq(domains.id, domainId));
	return cleanup;
}

export async function getDomainForUser(env: AppEnv, userId: string, domainId: string) {
	const db = getDb(env);
	const [domain] = await db
		.select()
		.from(domains)
		.where(and(eq(domains.id, domainId), or(eq(domains.userId, userId), eq(domains.adminUserId, userId))))
		.limit(1);
	if (domain) return domain;
	// The primary admin manages every domain, including domains assigned to another admin.
	const [user] = await db.select({ role: users.role, isPrimaryAdmin: users.isPrimaryAdmin }).from(users).where(eq(users.id, userId)).limit(1);
	if (!user || user.role !== "admin" || !user.isPrimaryAdmin) return null;
	const [anyDomain] = await db.select().from(domains).where(eq(domains.id, domainId)).limit(1);
	return anyDomain ?? null;
}

/**
 * Columns to write when the operator flips the "DNS skipped" flag.
 */
export function dnsSkippedUpdate(domain: typeof domains.$inferSelect, dnsSkipped: boolean): Partial<typeof domains.$inferInsert> {
	if (dnsSkipped || !isManualZone(domain.zoneId) || domain.status === "active") return { dnsSkipped };
	return { dnsSkipped, status: "active", routingEnabled: true, routingStatus: "manual" };
}
