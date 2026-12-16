#!/usr/bin/env node
/**
 * Fork-local patches applied to downloaded plugins after `fetch-plugins.mjs` and
 * `rebrand-plugins.mjs`. They add domain-scoped admin support to the Email app
 * (an admin assigned a domain may manage mailboxes and aliases on that domain
 * only) without forking the upstream plugin repositories. Idempotent.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const packagesDir = join(root, "packages");

const patches = [
	{
		file: "plugin-app-email/src/routes/mailboxes/route.ts",
		edits: [
			{
				from: '\t\t\t.where(and(eq(users.id, ownerUserId), eq(users.createdByUserId, user.id)))',
				to: '\t\t\t.where(eq(users.id, ownerUserId))',
			},
			{
				from: `\tconst canUseDomain = domain && (
\t\tdomain.userId === user.id ||
\t\t(user.canManageMailboxes && !!user.createdByUserId && domain.userId === user.createdByUserId)
\t);`,
				to: `\tconst canUseDomain = domain && (
\t\tdomain.userId === user.id ||
\t\tdomain.adminUserId === user.id ||
\t\t(user.canManageMailboxes && !!user.createdByUserId && domain.userId === user.createdByUserId)
\t);`,
			},
			{
				from: `\tconst canUseDomain = domain && (
\t\tdomain.userId === user.id ||
\t\tdomain.adminUserId === user.id ||
\t\t(user.canManageMailboxes && !!user.createdByUserId && domain.userId === user.createdByUserId)
\t);`,
				to: `\tconst [assignedScope] = await db.select({ id: domains.id }).from(domains).where(eq(domains.adminUserId, user.id)).limit(1);
\tconst canUseDomain = domain && (
\t\tdomain.userId === user.id ||
\t\tdomain.adminUserId === user.id ||
\t\t(!assignedScope && user.canManageMailboxes && !!user.createdByUserId && domain.userId === user.createdByUserId)
\t);`,
			},
		],
	},
	{
		file: "plugin-app-email/src/system/lib/mailboxes/settings-access.ts",
		edits: [
			{
				from: 'import { mailboxes, users } from "@lbkmail/plugin-sdk/host/db/schema";',
				to: 'import { domains, mailboxes, users } from "@lbkmail/plugin-sdk/host/db/schema";',
			},
			{
				from: `\tconst [owner] = await db
\t\t.select({ role: users.role, isPrimaryAdmin: users.isPrimaryAdmin })
\t\t.from(mailboxes)
\t\t.innerJoin(users, eq(mailboxes.userId, users.id))
\t\t.where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.disabled, false), isNull(users.deletedAt)))
\t\t.limit(1);
\tif (!owner || !canManageUserAccount(user, owner) || !(await getLicenseEntitlements(env)).canManageAccounts) {
\t\treturn access;
\t}`,
				to: `\tconst [owner] = await db
\t\t.select({ role: users.role, isPrimaryAdmin: users.isPrimaryAdmin, createdByUserId: users.createdByUserId, adminUserId: domains.adminUserId })
\t\t.from(mailboxes)
\t\t.innerJoin(users, eq(mailboxes.userId, users.id))
\t\t.innerJoin(domains, eq(mailboxes.domainId, domains.id))
\t\t.where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.disabled, false), isNull(users.deletedAt)))
\t\t.limit(1);
\tif (!owner || !canManageUserAccount(user, owner) || !(await getLicenseEntitlements(env)).canManageAccounts) {
\t\treturn access;
\t}
\tif (!user.isPrimaryAdmin && owner.adminUserId !== user.id && owner.createdByUserId !== user.id) {
\t\treturn access;
\t}`,
			},
		],
	},
	{
		file: "plugin-app-email/src/routes/mailboxes/[id]/route.ts",
		edits: [
			{
				from: 'import { mailboxes, users } from "@lbkmail/plugin-sdk/host/db/schema";',
				to: 'import { domains, mailboxes, users } from "@lbkmail/plugin-sdk/host/db/schema";',
			},
			{
				from: `\t\tconst [owner] = await db.select({ createdByUserId: users.createdByUserId, role: users.role, isPrimaryAdmin: users.isPrimaryAdmin }).from(users).where(eq(users.id, mailbox.userId)).limit(1);
\t\tallowed = mailbox.userId === user.id || (!!owner && owner.createdByUserId === user.id && canManageUserAccount(user, owner));`,
				to: `\t\tconst [owner] = await db.select({ createdByUserId: users.createdByUserId, role: users.role, isPrimaryAdmin: users.isPrimaryAdmin, adminUserId: domains.adminUserId }).from(users).innerJoin(domains, eq(domains.id, mailbox.domainId)).where(eq(users.id, mailbox.userId)).limit(1);
\t\tallowed = mailbox.userId === user.id || (!!owner && (owner.createdByUserId === user.id || owner.adminUserId === user.id) && canManageUserAccount(user, owner));`,
			},
		],
	},
	{
		file: "plugin-app-email/src/routes/mailboxes/[id]/aliases/route.ts",
		edits: [
			{
				from: 'import { and, eq, ne } from "drizzle-orm";',
				to: 'import { and, eq, ne, or } from "drizzle-orm";',
			},
			{
				from: `async function getDomainOwnerId(db: ReturnType<typeof getDb>, domainId: string) {
\tconst [domain] = await db
\t\t.select({ userId: domains.userId })
\t\t.from(domains)
\t\t.where(eq(domains.id, domainId))
\t\t.limit(1);
\treturn domain?.userId ?? null;
}`,
				to: `async function getDomainOwnerId(db: ReturnType<typeof getDb>, domainId: string) {
\tconst [domain] = await db
\t\t.select({ userId: domains.userId, adminUserId: domains.adminUserId })
\t\t.from(domains)
\t\t.where(eq(domains.id, domainId))
\t\t.limit(1);
\treturn domain ?? null;
}`,
			},
			{
				from: `function canCreateAddressesOn(user: Awaited<ReturnType<typeof requireUser>>, domainOwnerId: string) {
\treturn domainOwnerId === user.id || (user.canManageMailboxes && !!user.createdByUserId && domainOwnerId === user.createdByUserId);
}`,
				to: `function canCreateAddressesOn(user: Awaited<ReturnType<typeof requireUser>>, domain: { userId: string; adminUserId: string | null }) {
\treturn domain.userId === user.id || domain.adminUserId === user.id;
}`,
			},
			{
				from: `\tconst ownerId = await getDomainOwnerId(db, mailbox.domainId);
\tconst [aliases, availableDomains] = await Promise.all([
\t\tlistMailboxAliases(db, id),
\t\townerId
\t\t\t? db
\t\t\t\t\t.select({ id: domains.id, hostname: domains.hostname })
\t\t\t\t\t.from(domains)
\t\t\t\t\t.where(and(eq(domains.userId, ownerId), eq(domains.status, "active")))
\t\t\t: Promise.resolve([]),
\t]);`,
				to: `\tconst ownerDomain = await getDomainOwnerId(db, mailbox.domainId);
\tconst canUseAddresses = ownerDomain ? canCreateAddressesOn(user, ownerDomain) : false;
\tconst [aliases, availableDomains] = await Promise.all([
\t\tlistMailboxAliases(db, id),
\t\tcanUseAddresses
\t\t\t? db
\t\t\t\t\t.select({ id: domains.id, hostname: domains.hostname })
\t\t\t\t\t.from(domains)
\t\t\t\t\t.where(and(eq(domains.status, "active"), or(eq(domains.userId, user.id), eq(domains.adminUserId, user.id))))
\t\t\t: Promise.resolve([]),
\t]);`,
			},
			{
				from: `\tconst ownerId = await getDomainOwnerId(db, mailbox.domainId);
\tconst [domain] = ownerId && canCreateAddressesOn(user, ownerId)
\t\t? await db
\t\t\t\t.select({ id: domains.id, hostname: domains.hostname, zoneId: domains.zoneId, receivingProvider: domains.receivingProvider })
\t\t\t\t.from(domains)
\t\t\t\t.where(and(
\t\t\t\t\teq(domains.id, parsed.data.domainId),
\t\t\t\t\teq(domains.userId, ownerId),
\t\t\t\t\teq(domains.status, "active"),
\t\t\t\t))
\t\t\t\t.limit(1)
\t\t: [];`,
				to: `\tconst ownerDomain = await getDomainOwnerId(db, mailbox.domainId);
\tconst [domain] = ownerDomain && canCreateAddressesOn(user, ownerDomain)
\t\t? await db
\t\t\t\t.select({ id: domains.id, hostname: domains.hostname, zoneId: domains.zoneId, receivingProvider: domains.receivingProvider })
\t\t\t\t.from(domains)
\t\t\t\t.where(and(
\t\t\t\t\teq(domains.id, parsed.data.domainId),
\t\t\t\t\teq(domains.status, "active"),
\t\t\t\t\tor(eq(domains.userId, user.id), eq(domains.adminUserId, user.id)),
\t\t\t\t))
\t\t\t\t.limit(1)
\t\t: [];`,
			},
		],
	},
];

let changed = 0;
for (const patch of patches) {
	const path = join(packagesDir, patch.file);
	if (!existsSync(path)) continue;
	let text = readFileSync(path, "utf8");
	const crlf = text.includes("\r\n");
	const normalize = (value) => (crlf ? value.replace(/\n/g, "\r\n") : value);
	for (const edit of patch.edits) {
		const from = normalize(edit.from);
		const to = normalize(edit.to);
		if (text.includes(to)) continue;
		if (!text.includes(from)) {
			console.warn(`patch-plugins: pattern not found in ${patch.file}`);
			continue;
		}
		text = text.replace(from, to);
		changed += 1;
	}
	writeFileSync(path, text);
}
if (changed > 0) console.log(`Patched ${changed} plugin fragment${changed === 1 ? "" : "s"} for domain-scoped admins`);

// The fork ships only Vietnamese and English; drop the other catalogs bundled with the tracking plugin.
const trackingStrings = join(packagesDir, "plugin-email-tracking/src/strings.json");
if (existsSync(trackingStrings)) {
	const strings = JSON.parse(readFileSync(trackingStrings, "utf8"));
	const kept = Object.fromEntries(Object.entries(strings).filter(([locale]) => locale === "en" || locale === "vi"));
	if (Object.keys(kept).length !== Object.keys(strings).length) {
		writeFileSync(trackingStrings, `${JSON.stringify(kept, null, "\t")}\n`);
		console.log("Trimmed email-tracking strings to English and Vietnamese");
	}
}
