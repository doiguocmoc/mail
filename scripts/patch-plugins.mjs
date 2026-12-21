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
			{
				from: '\t\tcanCreateShared: user.role === "admin",',
				to: '\t\tcanCreateShared: false,',
			},
			{
				from: `\tconst mailboxType = parsed.data.type ?? "personal";
\tif (mailboxType === "shared" && user.role !== "admin") {
\t\treturn NextResponse.json({ error: "Only administrators can create shared inboxes" }, { status: 403 });
\t}
\tconst ownerUserId = mailboxType === "shared" ? user.id : parsed.data.ownerUserId ?? user.id;`,
				to: `\tconst mailboxType = parsed.data.type ?? "personal";
\tif (mailboxType === "shared") {
\t\treturn NextResponse.json({ error: "Shared mailboxes are not supported" }, { status: 403 });
\t}
\tconst ownerUserId = parsed.data.ownerUserId ?? user.id;`,
			},
			{
				from: 'import { and, eq } from "drizzle-orm";',
				to: 'import { and, eq, isNull } from "drizzle-orm";',
			},
			{
				from: `\tif (await isDomainPendingDeletion(env, domain.id)) {
\t\treturn NextResponse.json({ error: "This domain is scheduled for removal" }, { status: 409 });
\t}

\tconst id = newId("mbx");`,
				to: `\tif (await isDomainPendingDeletion(env, domain.id)) {
\t\treturn NextResponse.json({ error: "This domain is scheduled for removal" }, { status: 409 });
\t}
\tif (domain.maxMailboxes !== null && domain.maxMailboxes !== undefined) {
\t\tconst activeRows = await db
\t\t\t.select({ id: mailboxes.id })
\t\t\t.from(mailboxes)
\t\t\t.innerJoin(users, eq(mailboxes.userId, users.id))
\t\t\t.where(and(eq(mailboxes.domainId, domain.id), isNull(users.deletedAt)));
\t\tif (activeRows.length >= domain.maxMailboxes) {
\t\t\treturn NextResponse.json({ error: \`Domain email limit reached (\${activeRows.length}/\${domain.maxMailboxes}). Increase the limit in domain settings to add more emails.\`, code: "DOMAIN_EMAIL_LIMIT_REACHED" }, { status: 409 });
\t\t}
\t}

\tconst id = newId("mbx");`,
			},
			{
				from: `\t\tif (!owner || !canManageUserAccount(user, owner)) return NextResponse.json({ error: "Account not found" }, { status: 404 });
\t}
\tconst [domain] = await db`,
				to: `\t\tif (!owner || !canManageUserAccount(user, owner)) return NextResponse.json({ error: "Account not found" }, { status: 404 });
\t}
\tconst [existingOwnerMailbox] = await db.select({ id: mailboxes.id }).from(mailboxes).where(eq(mailboxes.userId, ownerUserId)).limit(1);
\tif (existingOwnerMailbox) {
\t\treturn NextResponse.json({ error: "Each account can only have one mailbox" }, { status: 409 });
\t}
\tconst [domain] = await db`,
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
			{
				from: '\t\t\tcanManageSharing: user.role === "admin" && mailbox.type === "shared" && mailbox.userId === user.id,',
				to: '\t\t\tcanManageSharing: false,',
			},
			{
				from: '\t\t\tcanManageSharing: user.role === "admin" && mailbox!.type === "shared" && mailbox!.userId === user.id,',
				to: '\t\t\tcanManageSharing: false,',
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

	// License removal: the fork ships without license checks or the license UI.
	{
		file: "plugin-app-booking/src/routes/booking/route.ts",
		edits: [
			{ from: 'import { getLicenseEntitlements } from "@lbkmail/plugin-sdk/host/lib/licenses/service";\n', to: "" },
			{ from: '\tconst canManageHosts = user.role === "admin" && (await getLicenseEntitlements(env)).canShareMailboxes;', to: '\tconst canManageHosts = user.role === "admin";' },
		],
	},
	{
		file: "plugin-app-booking/src/routes/booking/[eventId]/route.ts",
		edits: [
			{ from: 'import { getLicenseEntitlements } from "@lbkmail/plugin-sdk/host/lib/licenses/service";\n', to: "" },
			{ from: '\tconst canManageHosts = user.role === "admin" && (await getLicenseEntitlements(env)).canShareMailboxes;', to: '\tconst canManageHosts = user.role === "admin";' },
		],
	},
	{
		file: "plugin-app-email/src/routes/mailboxes/route.ts",
		edits: [
			{ from: 'import { getLicenseEntitlements } from "@lbkmail/plugin-sdk/host/lib/licenses/service";\n', to: "" },
			{ from: '\tconst [entitlements, senders] = await Promise.all([getLicenseEntitlements(env), senderOptions]);', to: '\tconst senders = await senderOptions;' },
			{ from: '\t\tcanCreateShared: user.role === "admin" && entitlements.canShareMailboxes,', to: '\t\tcanCreateShared: user.role === "admin",' },
			{ from: '\tif (mailboxType === "shared") {\n\t\tconst entitlements = await getLicenseEntitlements(env);\n\t\tif (user.role !== "admin" || !entitlements.canShareMailboxes) {\n\t\t\treturn NextResponse.json({ error: "A Team license is required to create shared inboxes" }, { status: 403 });\n\t\t}\n\t}', to: '\tif (mailboxType === "shared" && user.role !== "admin") {\n\t\treturn NextResponse.json({ error: "Only administrators can create shared inboxes" }, { status: 403 });\n\t}' },
		],
	},
	{
		file: "plugin-app-email/src/system/lib/mailboxes/settings-access.ts",
		edits: [
			{ from: 'import { getLicenseEntitlements } from "@lbkmail/plugin-sdk/host/lib/licenses/service";\n', to: "" },
			{ from: 'if (!owner || !canManageUserAccount(user, owner) || !(await getLicenseEntitlements(env)).canManageAccounts) {', to: 'if (!owner || !canManageUserAccount(user, owner)) {' },
		],
	},
	{
		file: "plugin-app-calendar/src/pages/(calendar)/layout.tsx",
		edits: [
			{ from: 'import { LicenseIndicator } from "@lbkmail/plugin-sdk/host/components/license-indicator";\n', to: "" },
			{ from: '                    <LicenseIndicator />\n', to: "" },
		],
	},
	{
		file: "plugin-app-drive/src/pages/(drive)/layout.tsx",
		edits: [
			{ from: 'import { LicenseIndicator } from "@lbkmail/plugin-sdk/host/components/license-indicator";\n', to: "" },
			{ from: '\t\t\t\t\t<LicenseIndicator />\n', to: "" },
		],
	},
	{
		file: "plugin-app-email/src/pages/(dashboard)/layout.tsx",
		edits: [
			{ from: 'import { LicenseIndicator } from "@lbkmail/plugin-sdk/host/components/license-indicator";\n', to: "" },
			{ from: '                      <LicenseIndicator />\n', to: "" },
		],
	},
	// Plugin tests that seeded the removed license_settings table.
	{
		file: "plugin-app-calendar/tests/calls.test.mjs",
		edits: [
			{ from: '\tdatabase.db.exec("INSERT INTO license_settings (id, instance_id, plan, state, features, updated_at) VALUES (\'default\', \'video-test\', \'team\', \'active\', \'[]\', 1)");\n', to: "" },
		],
	},
	{
		file: "plugin-app-contacts/tests/contacts-details-route.test.mjs",
		edits: [
			{ from: '\t\tINSERT INTO license_settings (id, instance_id, plan, state, features, updated_at) VALUES (\'default\', \'contacts-route-test\', \'team\', \'active\', \'[]\', 1);\n', to: "" },
		],
	},
	{
		file: "plugin-app-contacts/tests/contacts-import-route.test.mjs",
		edits: [
			{ from: '\t\tINSERT INTO license_settings (id, instance_id, plan, state, features, updated_at) VALUES (\'default\', \'contacts-import-test\', \'team\', \'active\', \'[]\', 1);\n', to: "" },
		],
	},
	{
		file: "plugin-app-email/tests/messages-route-performance.test.mjs",
		edits: [
			{ from: '\t\tINSERT INTO license_settings (id, instance_id, plan, state, updated_at) VALUES (\'default\', \'test\', \'team\', \'active\', 0);\n', to: "" },
			{ from: 'test("missing, disabled, private, invalid grants and inactive sharing remain inaccessible", async (t) => {', to: 'test("missing, disabled, private and invalid grants remain inaccessible", async (t) => {' },
			{ from: '\tf.database.db.exec("UPDATE mailbox_access SET permission = \'read_only\'; UPDATE license_settings SET state = \'inactive\'");\n\tassert.equal((await GET(request("mailboxId=shared"))).status, 404);\n', to: "" },
		],
	},
	{
		file: "plugin-app-email/tests/mailbox-settings-management.test.mjs",
		edits: [
			{ from: 'async function fixture(t, plan = "team") {', to: 'async function fixture(t) {' },
			{ from: '\t\tINSERT INTO license_settings (id, instance_id, plan, state, features, updated_at)\n\t\t\tVALUES (\'default\', \'settings-test\', \'team\', \'active\', \'[]\', 1);\n', to: "" },
			{ from: '\tsql.prepare("UPDATE license_settings SET plan=?, state=? WHERE id=\'default\'").run(plan, plan === "community" ? "inactive" : "active");\n', to: "" },
			{ from: 'test("administrative mailbox settings preserve the account license requirement", async t => {\n\tfor (const plan of ["community", "pro"]) {\n\t\tconst f = await fixture(t, plan);\n\t\tassert.equal((await f.read("primary", "m-sam")).status, plan === "pro" ? 200 : 404);\n\t\tassert.equal((await f.patch("primary", "m-sam", { displayName: "Licensed" })).status, plan === "pro" ? 200 : 404);\n\t\tassert.equal((await f.patch("sam", "m-sales", { displayName: "My Sales" })).status, 200);\n\t}\n});', to: 'test("the primary admin can manage any account mailbox settings", async t => {\n\tconst f = await fixture(t);\n\tassert.equal((await f.read("primary", "m-sam")).status, 200);\n\tassert.equal((await f.patch("primary", "m-sam", { displayName: "Managed" })).status, 200);\n\tassert.equal((await f.patch("sam", "m-sales", { displayName: "My Sales" })).status, 200);\n});' },
		],
	},
	{
		file: "plugin-email-tracking/tests/plugin-email-tracking.test.mjs",
		edits: [
			{ from: '\t\t// Sharing a mailbox is a licensed feature.\n\t\tawait db.insert(core.schema.licenseSettings).values({ id: "default", instanceId: "test", plan: "team", state: "active" });\n', to: "" },
		],
	},
	{
		file: "plugin-app-email/src/system/components/dashboard-nav.tsx",
		edits: [
			{
				from: 'import { usePathname } from "next/navigation";',
				to: 'import { usePathname, useRouter } from "next/navigation";',
			},
			{
				from: 'import { Button } from "@lbkmail/plugin-sdk/host/components/ui/button";',
				to: 'import { Button } from "@lbkmail/plugin-sdk/host/components/ui/button";\nimport { confirmDestructive } from "@lbkmail/plugin-sdk/host/design-system";',
			},
			{
				from: 'import { setConversationLabel } from "../lib/labels/client";',
				to: 'import { deleteLabel, setConversationLabel } from "../lib/labels/client";',
			},
			{
				from: '  const pathname = usePathname();',
				to: '  const pathname = usePathname();\n  const router = useRouter();',
			},
			{
				from: '  const [addingFolder, setAddingFolder] = useState(false);',
				to: '  const [addingFolder, setAddingFolder] = useState(false);\n  const [deletingFolder, setDeletingFolder] = useState(false);',
			},
			{
				from: `    } catch {
      setFolderError(t("auth.serverUnreachable"));
    } finally {
      setAddingFolder(false);
    }
  }`,
				to: `    } catch {
      setFolderError(t("auth.serverUnreachable"));
    } finally {
      setAddingFolder(false);
    }
  }

  async function removeFolder() {
    if (!editingFolderId || addingFolder || deletingFolder) return;
    const targetName = folders.find((item) => item.id === editingFolderId)?.name ?? newFolderName;
    if (!(await confirmDestructive(t("label.deleteConfirm", { name: targetName })))) return;

    setDeletingFolder(true);
    setFolderError(null);
    try {
      const deletedId = editingFolderId;
      await deleteLabel(deletedId);
      setFolders((items) => items.filter((item) => item.id !== deletedId));
      setFolderDialogOpen(false);
      setEditingFolderId(null);
      setNewFolderName("");
      setNewFolderColor(DEFAULT_FOLDER_COLOR);
      if (pathname === \`/labels/\${deletedId}\` || pathname.startsWith(\`/labels/\${deletedId}/\`)) {
        router.replace("/inbox");
      }
    } catch (error) {
      setFolderError(error instanceof Error ? error.message : t("label.changeFailed"));
    } finally {
      setDeletingFolder(false);
    }
  }`,
			},
			{
				from: `          {
            id: "more",
            before: minimal ? undefined : <NavToggle expanded={moreOpen} onClick={toggleMore} />,
            visibleIds: (ordered) => showAllMoreLinks ? ordered : ordered.filter((id) => isActiveHref(id)),
            items: moreLinks.map((link) => ({ id: link.href!, node: <NavItem link={link} /> })),
          },
        ]}
      />`,
				to: `          {
            id: "more",
            before: !minimal && !moreOpen ? <NavToggle expanded={false} onClick={toggleMore} /> : undefined,
            visibleIds: (ordered) => showAllMoreLinks ? ordered : ordered.filter((id) => isActiveHref(id)),
            items: moreLinks.map((link) => ({ id: link.href!, node: <NavItem link={link} /> })),
          },
        ]}
      />
      {!minimal && moreOpen && <NavToggle expanded={true} onClick={toggleMore} />}`,
			},
			{
				from: `                  {folderError && <p role="alert" className="text-sm text-red-600">{folderError}</p>}
                  <Button
                    type="submit"
                    disabled={addingFolder || !newFolderName.trim()}
                  >
                    {editingFolderId
                      ? t(addingFolder ? "common.saving" : "common.save")
                      : t(addingFolder ? "navigation.creating" : "navigation.createFolder")}
                  </Button>`,
				to: `                  {folderError && <p role="alert" className="text-sm text-red-600">{folderError}</p>}
                  {editingFolderId ? (
                    <div className="flex items-center justify-between gap-2">
                      <Button
                        type="submit"
                        disabled={addingFolder || deletingFolder || !newFolderName.trim()}
                      >
                        {t(addingFolder ? "common.saving" : "common.save")}
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        disabled={addingFolder || deletingFolder}
                        onClick={() => void removeFolder()}
                      >
                        {t("label.delete")}
                      </Button>
                    </div>
					) : (
                    <Button
                      type="submit"
                      disabled={addingFolder || !newFolderName.trim()}
                    >
                      {t(addingFolder ? "navigation.creating" : "navigation.createFolder")}
                    </Button>
                  )}`,
			},
		],
	},

	// Cloudflare and Vercel removal in downloaded plugins.
	{
		file: "plugin-app-drive/src/routes/drive/upload/route.ts",
		edits: [
			{ from: 'import { isVercelRuntime } from "@lbkmail/plugin-sdk/host/lib/runtime";\n', to: "" },
			{ from: "const newPartBytes = isVercelRuntime(env) ? DRIVE_VERCEL_PART_BYTES : DRIVE_PART_BYTES;", to: "const newPartBytes = DRIVE_PART_BYTES;" },
			{ from: "const limit = await getDriveStorageLimit(env);", to: "const limit = await getDriveStorageLimit(env, ownerId);" },
		],
	},
	{
		file: "plugin-app-drive/src/routes/drive/items/route.ts",
		edits: [
			{ from: "storageLimit: await getDriveStorageLimit(env)", to: "storageLimit: await getDriveStorageLimit(env, user.id)" },
		],
	},
	{
		file: "plugin-app-drive/src/routes/messages/[messageId]/attachments/[attachmentId]/save-to-drive/route.ts",
		edits: [
			{ from: "const limit = await getDriveStorageLimit(env);", to: "const limit = await getDriveStorageLimit(env, user.id);" },
		],
	},
	{
		file: "plugin-app-email/src/routes/drafts/[id]/attachments/route.ts",
		edits: [
			{
				from: 'import { getOutboundAttachmentMaxMb } from "@lbkmail/plugin-sdk/host/lib/email/attachment-policy";',
				to: 'import { getOutboundAttachmentMaxMb } from "@lbkmail/plugin-sdk/host/lib/email/attachment-policy";\nimport { hasAccountStorageSpace } from "@lbkmail/plugin-sdk/host/lib/drive/storage";',
			},
			{
				from: '\tif (existing.length + files.length > MAX_ATTACHMENT_COUNT || outgoingSizeError([...existing, ...files].map((file) => file.size), maxMb)) return Response.json({ error: "Draft attachments exceed the allowed count or outgoing size limit" }, { status: 400 });',
				to: '\tif (existing.length + files.length > MAX_ATTACHMENT_COUNT || outgoingSizeError([...existing, ...files].map((file) => file.size), maxMb)) return Response.json({ error: "Draft attachments exceed the allowed count or outgoing size limit" }, { status: 400 });\n\tconst incomingBytes = files.reduce((sum, file) => sum + file.size, 0);\n\tif (!(await hasAccountStorageSpace(db, user.id, incomingBytes)).ok) return Response.json({ error: "Storage quota exceeded" }, { status: 413 });',
			},
		],
	},
	{
		file: "plugin-app-email/src/routes/drafts/[id]/attachments/multipart/route.ts",
		edits: [
			{
				from: 'import { getOutboundAttachmentMaxMb } from "@lbkmail/plugin-sdk/host/lib/email/attachment-policy";',
				to: 'import { getOutboundAttachmentMaxMb } from "@lbkmail/plugin-sdk/host/lib/email/attachment-policy";\nimport { hasAccountStorageSpace } from "@lbkmail/plugin-sdk/host/lib/drive/storage";',
			},
			{
				from: '\tif (parts > DRIVE_MAX_PARTS) return NextResponse.json({ error: "File is too large" }, { status: 413 });',
				to: '\tif (parts > DRIVE_MAX_PARTS) return NextResponse.json({ error: "File is too large" }, { status: 413 });\n\tif (!(await hasAccountStorageSpace(db, user.id, size)).ok) return NextResponse.json({ error: "Storage quota exceeded" }, { status: 413 });',
			},
		],
	},
	{
		file: "plugin-app-email/src/system/lib/email/raw-sweeper.ts",
		edits: [
			{ from: 'import { isNodeRuntime, isVercelRuntime } from "@lbkmail/plugin-sdk/host/lib/runtime";', to: 'import { isNodeRuntime } from "@lbkmail/plugin-sdk/host/lib/runtime";' },
			{ from: "const minAgeMs = isNodeRuntime(env) || isVercelRuntime(env) ? DAY_MS : QUEUE_RECOVERY_AGE_MS;", to: "const minAgeMs = isNodeRuntime(env) ? DAY_MS : QUEUE_RECOVERY_AGE_MS;" },
		],
	},
	{
		file: "plugin-app-email/src/routes/mailboxes/utils.ts",
		edits: [
			{ from: 'import { ensureEmailRoutingRuleToWorker } from "@lbkmail/plugin-sdk/host/lib/cloudflare-api";\n', to: "" },
			{
				from: `\ttry {
\t\tawait ensureEmailRoutingRuleToWorker(env, domain.zoneId, user.email);
\t} catch {
\t\t// Mailbox visibility should not depend on routing API availability.
\t}
`,
				to: "",
			},
		],
	},
	{
		file: "plugin-app-email/src/routes/mailboxes/[id]/aliases/route.ts",
		edits: [
			{ from: 'import { deleteEmailRoutingRuleForAddress, ensureEmailRoutingRuleToWorker } from "@lbkmail/plugin-sdk/host/lib/cloudflare-api";\n', to: "" },
			{
				from: `\t// Worker routes only matter when Cloudflare is what receives this domain's
\t// mail; for Resend/SES domains the alias resolves inside provider intake.
\tif (domain.receivingProvider === "cloudflare") {
\t\ttry {
\t\t\tawait ensureEmailRoutingRuleToWorker(env, domain.zoneId, \`\${createdLocalPart}@\${domain.hostname}\`);
\t\t} catch (error) {
\t\t\tconsole.error("ensureEmailRoutingRuleToWorker", error);
\t\t\tawait db.delete(mailboxAliases).where(eq(mailboxAliases.id, createdId));
\t\t\treturn NextResponse.json(
\t\t\t\t{ error: "Failed to create the Cloudflare Email Routing rule for this alias. Please try again." },
\t\t\t\t{ status: 502 },
\t\t\t);
\t\t}
\t}
`,
				to: "",
			},
			{
				from: `\tif (updates.enabled === true && alias.receivingProvider === "cloudflare") {
\t\t// Re-enabling must restore delivery too: make sure the Cloudflare rule is
\t\t// there before the worker starts accepting the address again.
\t\ttry {
\t\t\tawait ensureEmailRoutingRuleToWorker(env, alias.zoneId, \`\${alias.localPart}@\${alias.hostname}\`);
\t\t} catch (error) {
\t\t\tconsole.error("ensureEmailRoutingRuleToWorker", error);
\t\t\treturn NextResponse.json(
\t\t\t\t{ error: "Failed to restore the Cloudflare Email Routing rule for this alias. Please try again." },
\t\t\t\t{ status: 502 },
\t\t\t);
\t\t}
\t}
`,
				to: "",
			},
			{
				from: `\tif (!domainAliasMailbox && alias.receivingProvider === "cloudflare") {
\t\ttry {
\t\t\tawait deleteEmailRoutingRuleForAddress(env, alias.zoneId, \`\${alias.localPart}@\${alias.hostname}\`);
\t\t} catch (error) {
\t\t\tconsole.error("deleteEmailRoutingRuleForAddress", error);
\t\t\treturn NextResponse.json(
\t\t\t\t{ error: "Failed to remove the Cloudflare Email Routing rule for this alias. Please try again." },
\t\t\t\t{ status: 502 },
\t\t\t);
\t\t}
\t}
`,
				to: "",
			},
		],
	},
	{
		file: "plugin-app-booking/package.json",
		edits: [
			{
				from: '\t\t"kind": "app",\n\t\t"legacy": true,',
				to: '\t\t"kind": "app",\n\t\t"legacy": true,\n\t\t"defaultEnabled": false,',
			},
		],
	},
	{
		file: "plugin-app-drive/package.json",
		edits: [
			{
				from: '\t\t"kind": "app",\n\t\t"legacy": true,',
				to: '\t\t"kind": "app",\n\t\t"legacy": true,\n\t\t"defaultEnabled": false,',
			},
		],
	},
	{
		file: "plugin-email-unified-inbox/src/components/unified-settings.tsx",
		edits: [
			{
				from: `const PAGES = [
\t{ id: "sections", title: "Unified sections" },
\t{ id: "inboxes", title: "Inboxes" },
] as const;`,
				to: `const PAGES = [
\t{ id: "sections", titleKey: "unifiedInbox.sections" },
\t{ id: "inboxes", titleKey: "unifiedInbox.inboxes" },
] as const;`,
			},
			{
				from: `\t\t\t<nav aria-label="Unified inbox settings" className="flex gap-px md:sticky md:top-24 md:w-44 md:shrink-0 md:flex-col">`,
				to: `\t\t\t<nav aria-label={t("unifiedInbox.settingsLabel")} className="flex gap-px md:sticky md:top-24 md:w-44 md:shrink-0 md:flex-col">`,
			},
			{
				from: `\t\t\t\t\t\t{item.title}`,
				to: `\t\t\t\t\t\t{t(item.titleKey)}`,
			},
			{
				from: `\t\t\t{failed && <p role="alert" className="pt-4 text-sm text-danger">Could not save. Try again.</p>}`,
				to: `\t\t\t{failed && <p role="alert" className="pt-4 text-sm text-danger">{t("unifiedInbox.saveFailed")}</p>}`,
			},
		],
	},
	{
		file: "plugin-app-email/src/system/components/messages/message-split-layout.tsx",
		edits: [
			{
				from: 'import { readColumnWidth, readInitialColumnWidth, saveColumnWidth } from "@lbkmail/plugin-sdk/host/components/column-width-preferences";',
				to: 'import { readOptionalColumnWidth, readOptionalInitialColumnWidth, saveColumnWidth } from "@lbkmail/plugin-sdk/host/components/column-width-preferences";',
			},
			{
				from: `\tconst [listWidth, setListWidth] = useState(360);
\tconst [containerWidth, setContainerWidth] = useState(0);
\tconst [twoColumnReading] = useTwoColumnReading();
\tconst containerRef = useRef<HTMLDivElement>(null);
\tconst narrowViewport = useIsSingleColumnViewport();
\tconst startWidth = useRef(listWidth);
\tconst resizedWidth = useRef(listWidth);`,
				to: `\tconst [listWidth, setListWidth] = useState<number | null>(null);
\tconst [containerWidth, setContainerWidth] = useState(0);
\tconst [twoColumnReading] = useTwoColumnReading();
\tconst containerRef = useRef<HTMLDivElement>(null);
\tconst narrowViewport = useIsSingleColumnViewport();
\tconst startWidth = useRef(0);
\tconst resizedWidth = useRef(0);`,
			},
			{
				from: '\tconst renderedListWidth = Math.max(250, Math.min(listWidth, (containerWidth || 1000) - READER_MIN_WIDTH));',
				to: '\tconst renderedListWidth = Math.max(250, Math.min(listWidth ?? Math.round((containerWidth || 1000) / 2), (containerWidth || 1000) - READER_MIN_WIDTH));',
			},
			{
				from: `\tuseLayoutEffect(() => {
\t\t// eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is client-only; restoring it in a lazy initialiser would mismatch the server-rendered markup.
\t\tsetListWidth(readInitialColumnWidth("message-list", 360, 250, 1200));
\t}, []);

\tuseEffect(() => {
\t\tif (!userId) return;
\t\tconst savedWidth = readColumnWidth(userId, "message-list", readInitialColumnWidth("message-list", 360, 250, 1200), 250, 1200);
\t\t// eslint-disable-next-line react-hooks/set-state-in-effect -- the per-user width lives in localStorage and is only known once the user id resolves.
\t\tsetListWidth(savedWidth);
\t\tsaveColumnWidth(userId, "message-list", savedWidth);
\t}, [userId]);`,
				to: `\tuseLayoutEffect(() => {
\t\t// eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is client-only; restoring it in a lazy initialiser would mismatch the server-rendered markup.
\t\tsetListWidth(readOptionalInitialColumnWidth("message-list-v2", 250, 1200));
\t}, []);

\tuseEffect(() => {
\t\tif (!userId) return;
\t\tconst savedWidth = readOptionalColumnWidth(userId, "message-list-v2", 250, 1200)
\t\t\t?? readOptionalInitialColumnWidth("message-list-v2", 250, 1200);
\t\t// eslint-disable-next-line react-hooks/set-state-in-effect -- the per-user width lives in localStorage and is only known once the user id resolves.
\t\tsetListWidth(savedWidth);
\t\tif (savedWidth !== null) saveColumnWidth(userId, "message-list-v2", savedWidth);
\t}, [userId]);`,
			},
			{
				from: '<div ref={containerRef} className={`h-full min-h-0 overflow-hidden ${twoColumns ? "grid" : ""}`} style={twoColumns ? { gridTemplateColumns: `${renderedListWidth}px minmax(0,1fr)` } : undefined}>',
				to: '<div ref={containerRef} className={`h-full min-h-0 overflow-hidden ${twoColumns ? "grid" : ""}`} style={twoColumns ? { gridTemplateColumns: listWidth === null ? "minmax(0,1fr) minmax(0,1fr)" : `${renderedListWidth}px minmax(0,1fr)` } : undefined}>',
			},
			{
				from: `\t\t\t\t\t\t\tonResizeStart={() => { startWidth.current = listWidth; resizedWidth.current = listWidth; }}
\t\t\t\t\t\t\tonResize={(delta) => {
\t\t\t\t\t\t\t\tconst requestedWidth = startWidth.current + delta;
\t\t\t\t\t\t\t\tsetForcedMinimal(requestedWidth < 250);
\t\t\t\t\t\t\t\tresizedWidth.current = Math.max(250, Math.min(requestedWidth, Math.max(250, (containerRef.current?.clientWidth ?? 1000) - READER_MIN_WIDTH)));
\t\t\t\t\t\t\t\tsetListWidth(resizedWidth.current);
\t\t\t\t\t\t\t}}
\t\t\t\t\t\t\tonResizeEnd={() => saveColumnWidth(userId, "message-list", resizedWidth.current)}`,
				to: `\t\t\t\t\t\t\tonResizeStart={() => {
\t\t\t\t\t\t\t\tconst currentWidth = listWidth ?? Math.round((containerRef.current?.clientWidth ?? 1000) / 2);
\t\t\t\t\t\t\t\tstartWidth.current = currentWidth;
\t\t\t\t\t\t\t\tresizedWidth.current = currentWidth;
\t\t\t\t\t\t\t}}
\t\t\t\t\t\t\tonResize={(delta) => {
\t\t\t\t\t\t\t\tconst requestedWidth = startWidth.current + delta;
\t\t\t\t\t\t\t\tsetForcedMinimal(requestedWidth < 250);
\t\t\t\t\t\t\t\tresizedWidth.current = Math.max(250, Math.min(requestedWidth, Math.max(250, (containerRef.current?.clientWidth ?? 1000) - READER_MIN_WIDTH)));
\t\t\t\t\t\t\t\tsetListWidth(resizedWidth.current);
\t\t\t\t\t\t\t}}
\t\t\t\t\t\t\tonResizeEnd={() => saveColumnWidth(userId, "message-list-v2", resizedWidth.current)}`,
			},
		],
	},
];

let changed = 0;
for (const patch of patches) {
	const path = join(packagesDir, patch.file);
	if (!existsSync(path)) continue;
	// Patches are written with LF; normalise so a Windows checkout and a Linux build patch the same way.
	let text = readFileSync(path, "utf8").replaceAll(String.fromCharCode(13, 10), String.fromCharCode(10));
	for (const edit of patch.edits) {
		if (edit.to ? text.includes(edit.to) : !text.includes(edit.from)) continue;
		if (!text.includes(edit.from)) {
			console.warn(`patch-plugins: pattern not found in ${patch.file}`);
			continue;
		}
		text = text.replaceAll(edit.from, edit.to);
		changed += 1;
	}
	writeFileSync(path, text);
}
if (changed > 0) console.log(`Patched ${changed} plugin fragment${changed === 1 ? "" : "s"} for the LBK Mail fork`);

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
