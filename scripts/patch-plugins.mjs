#!/usr/bin/env node
/**
 * Fork-local patches applied to downloaded plugins after `fetch-plugins.mjs` and
 * `rebrand-plugins.mjs`. They add domain-scoped admin support to the Email app
 * (a domain's assigned admin may manage mailboxes on that domain) without
 * forking the upstream plugin repositories. Idempotent: already-patched files
 * are skipped.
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
				from: '\tconst canUseDomain = domain && (\n\t\tdomain.userId === user.id ||\n\t\t(user.canManageMailboxes && !!user.createdByUserId && domain.userId === user.createdByUserId)\n\t);',
				to: '\tconst canUseDomain = domain && (\n\t\tdomain.userId === user.id ||\n\t\tdomain.adminUserId === user.id ||\n\t\t(user.canManageMailboxes && !!user.createdByUserId && domain.userId === user.createdByUserId)\n\t);',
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
				from: '\tconst [owner] = await db\n\t\t.select({ role: users.role, isPrimaryAdmin: users.isPrimaryAdmin })\n\t\t.from(mailboxes)\n\t\t.innerJoin(users, eq(mailboxes.userId, users.id))\n\t\t.where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.disabled, false), isNull(users.deletedAt)))\n\t\t.limit(1);\n\tif (!owner || !canManageUserAccount(user, owner) || !(await getLicenseEntitlements(env)).canManageAccounts) {\n\t\treturn access;\n\t}',
				to: '\tconst [owner] = await db\n\t\t.select({ role: users.role, isPrimaryAdmin: users.isPrimaryAdmin, createdByUserId: users.createdByUserId, adminUserId: domains.adminUserId })\n\t\t.from(mailboxes)\n\t\t.innerJoin(users, eq(mailboxes.userId, users.id))\n\t\t.innerJoin(domains, eq(mailboxes.domainId, domains.id))\n\t\t.where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.disabled, false), isNull(users.deletedAt)))\n\t\t.limit(1);\n\tif (!owner || !canManageUserAccount(user, owner) || !(await getLicenseEntitlements(env)).canManageAccounts) {\n\t\treturn access;\n\t}\n\tif (!user.isPrimaryAdmin && owner.adminUserId !== user.id && owner.createdByUserId !== user.id) {\n\t\treturn access;\n\t}',
			},
		],
	},
	{
		file: "plugin-app-email/src/routes/mailboxes/[id]/route.ts",
		edits: [
			{
				from: '\t\tconst [owner] = await db.select({ createdByUserId: users.createdByUserId, role: users.role, isPrimaryAdmin: users.isPrimaryAdmin }).from(users).where(eq(users.id, mailbox.userId)).limit(1);\n\t\tallowed = mailbox.userId === user.id || (!!owner && owner.createdByUserId === user.id && canManageUserAccount(user, owner));',
				to: '\t\tconst [owner] = await db.select({ createdByUserId: users.createdByUserId, role: users.role, isPrimaryAdmin: users.isPrimaryAdmin, adminUserId: domains.adminUserId }).from(users).innerJoin(domains, eq(domains.id, mailbox.domainId)).where(eq(users.id, mailbox.userId)).limit(1);\n\t\tallowed = mailbox.userId === user.id || (!!owner && (owner.createdByUserId === user.id || owner.adminUserId === user.id) && canManageUserAccount(user, owner));',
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
