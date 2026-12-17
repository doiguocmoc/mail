import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "tests", ".tmp-storage-plans-"));
after(() => rmSync(outDir, { recursive: true, force: true }));

await build({
	entryPoints: {
		plans: join(root, "src/lib/plans.ts"),
		quota: join(root, "src/lib/storage/quota.ts"),
		schema: join(root, "src/db/schema/index.ts"),
	},
	outdir: outDir,
	outExtension: { ".js": ".mjs" },
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	alias: { "@": join(root, "src") },
	packages: "external",
	logLevel: "silent",
});

const load = (name) => import(pathToFileURL(join(outDir, `${name}.mjs`)).href);
const plans = await load("plans");
const quota = await load("quota");
const schema = await load("schema");

const GIB = 1024 ** 3;

test("storage plan limits are 2GB, 5GB, and 10GB", () => {
	assert.equal(plans.planLimitBytes("standard"), 2 * GIB);
	assert.equal(plans.planLimitBytes("pro"), 5 * GIB);
	assert.equal(plans.planLimitBytes("max"), 10 * GIB);
	assert.equal(plans.normalizeStoragePlan("unknown"), "standard");
});

test("domain admins are capped by domain plan while primary admin can set any plan", () => {
	assert.deepEqual(plans.allowedPlansForDomain("standard", false), ["standard"]);
	assert.deepEqual(plans.allowedPlansForDomain("pro", false), ["standard", "pro"]);
	assert.deepEqual(plans.allowedPlansForDomain("max", false), ["standard", "pro", "max"]);
	assert.deepEqual(plans.allowedPlansForDomain("standard", true), ["standard", "pro", "max"]);

	assert.equal(plans.canActorSetAccountPlan(false, "standard", "standard"), true);
	assert.equal(plans.canActorSetAccountPlan(false, "pro", "standard"), false);
	assert.equal(plans.canActorSetAccountPlan(false, "pro", "pro"), true);
	assert.equal(plans.canActorSetAccountPlan(false, "max", "pro"), false);
	assert.equal(plans.canActorSetAccountPlan(true, "max", "standard"), true);
});

test("getAccountStorageUsed sums all services without double counting Save-to-Drive objects", async () => {
	const sqlite = new Database(":memory:");
	sqlite.exec(`
		CREATE TABLE users (
			id text PRIMARY KEY,
			email text NOT NULL,
			password_hash text NOT NULL,
			name text NOT NULL,
			role text NOT NULL DEFAULT 'user',
			is_primary_admin integer NOT NULL DEFAULT 0,
			disabled integer NOT NULL DEFAULT 0,
			can_manage_mailboxes integer NOT NULL DEFAULT 0,
			can_manage_domains integer NOT NULL DEFAULT 0,
			can_manage_users integer NOT NULL DEFAULT 0,
			calendar_enabled integer NOT NULL DEFAULT 1,
			drive_enabled integer NOT NULL DEFAULT 1,
			storage_plan text NOT NULL DEFAULT 'standard',
			storage_limit_bytes integer,
			keyboard_shortcuts_enabled integer NOT NULL DEFAULT 0,
			spam_protection_enabled integer NOT NULL DEFAULT 1,
			spam_strictness text NOT NULL DEFAULT 'normal',
			show_full_recipient_addresses integer NOT NULL DEFAULT 0,
			remote_content_mode text NOT NULL DEFAULT 'allow',
			totp_enabled integer NOT NULL DEFAULT 0,
			require_second_factor integer NOT NULL DEFAULT 0,
			passkey_count integer NOT NULL DEFAULT 0,
			security_version integer NOT NULL DEFAULT 0,
			created_at integer NOT NULL
		);
		CREATE TABLE drive_items (
			id text PRIMARY KEY,
			owner_id text NOT NULL,
			parent_id text,
			kind text NOT NULL,
			name text NOT NULL,
			r2_key text,
			size integer NOT NULL DEFAULT 0,
			content_type text NOT NULL DEFAULT 'application/octet-stream',
			upload_id text,
			upload_part_size integer,
			upload_fingerprint text,
			link_token text,
			trashed_at integer,
			created_at integer NOT NULL,
			updated_at integer NOT NULL
		);
		CREATE TABLE messages (
			id text PRIMARY KEY,
			user_id text NOT NULL,
			mailbox_id text,
			direction text NOT NULL,
			provider_message_id text,
			folder_id text,
			from_addr text NOT NULL,
			to_addr text NOT NULL,
			subject text,
			text_body text,
			html_body text,
			status text NOT NULL DEFAULT 'received',
			read integer NOT NULL DEFAULT 0,
			starred integer NOT NULL DEFAULT 0,
			private_draft integer NOT NULL DEFAULT 0,
			has_unsubscribe integer NOT NULL DEFAULT 0,
			created_at integer NOT NULL
		);
		CREATE TABLE message_attachments (
			id text PRIMARY KEY,
			message_id text NOT NULL,
			filename text NOT NULL,
			content_type text NOT NULL,
			size integer NOT NULL,
			disposition text NOT NULL DEFAULT 'attachment',
			content_id text,
			r2_key text NOT NULL,
			trashed_at integer,
			created_at integer NOT NULL
		);
	`);
	const db = drizzle(sqlite, { schema });
	const now = Date.now();
	sqlite.prepare(
		"INSERT INTO users (id, email, password_hash, name, storage_plan, created_at) VALUES (?, ?, ?, ?, ?, ?)"
	).run("usr-1", "u@example.com", "x", "User", "standard", now);
	sqlite.prepare(
		"INSERT INTO drive_items (id, owner_id, kind, name, r2_key, size, created_at, updated_at) VALUES (?, ?, 'file', ?, ?, ?, ?, ?)"
	).run("drv-1", "usr-1", "a.bin", "k-drive", 1000, now, now);
	sqlite.prepare(
		"INSERT INTO drive_items (id, owner_id, kind, name, r2_key, size, created_at, updated_at) VALUES (?, ?, 'file', ?, ?, ?, ?, ?)"
	).run("drv-shared", "usr-1", "att.pdf", "k-shared", 500, now, now);
	sqlite.prepare(
		"INSERT INTO messages (id, user_id, direction, from_addr, to_addr, subject, text_body, html_body, created_at) VALUES (?, ?, 'inbound', ?, ?, ?, ?, ?, ?)"
	).run("msg-1", "usr-1", "a@example.com", "u@example.com", "Hello", "BodyText", "<p>Hi</p>", now);
	sqlite.prepare(
		"INSERT INTO message_attachments (id, message_id, filename, content_type, size, r2_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
	).run("att-1", "msg-1", "att.pdf", "application/pdf", 500, "k-shared", now);
	sqlite.prepare(
		"INSERT INTO message_attachments (id, message_id, filename, content_type, size, r2_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
	).run("att-2", "msg-1", "other.bin", "application/octet-stream", 250, "k-email", now);

	const usage = await quota.getAccountStorageUsed(db, "usr-1");
	// drive: 1000 + 500 = 1500; email: 250 (att-2 only, att-1 is deduplicated) + (5+8+9 = 22) = 272; total = 1772
	assert.equal(usage.drive, 1500);
	assert.equal(usage.email, 272);
	assert.equal(usage.total, 1772);

	const fits = await quota.hasAccountStorageSpace(db, "usr-1", 2 * GIB - 1772);
	assert.equal(fits.ok, true);
	const over = await quota.hasAccountStorageSpace(db, "usr-1", 2 * GIB - 1771);
	assert.equal(over.ok, false);

	// Upgrading user to pro (5GB) allows the same upload
	sqlite.exec("UPDATE users SET storage_plan = 'pro' WHERE id = 'usr-1'");
	const proFits = await quota.hasAccountStorageSpace(db, "usr-1", 2 * GIB);
	assert.equal(proFits.ok, true);
	assert.equal(proFits.limit, 5 * GIB);
	sqlite.close();
});

test("configured plan limits and per-account custom storage limit override defaults", async () => {
	const sqlite = new Database(":memory:");
	sqlite.exec(`
		CREATE TABLE app_settings (
			id text PRIMARY KEY,
			plan_standard_bytes integer,
			plan_pro_bytes integer,
			plan_max_bytes integer
		);
		CREATE TABLE users (
			id text PRIMARY KEY,
			email text NOT NULL,
			password_hash text NOT NULL,
			name text NOT NULL,
			storage_plan text NOT NULL DEFAULT 'standard',
			storage_limit_bytes integer,
			created_at integer NOT NULL
		);
		CREATE TABLE drive_items (id text PRIMARY KEY, owner_id text NOT NULL, size integer NOT NULL DEFAULT 0);
		CREATE TABLE messages (id text PRIMARY KEY, user_id text NOT NULL, subject text, text_body text, html_body text);
		CREATE TABLE message_attachments (id text PRIMARY KEY, message_id text NOT NULL, size integer NOT NULL, r2_key text NOT NULL);
	`);
	const db = drizzle(sqlite, { schema });
	const now = Date.now();
	sqlite.prepare("INSERT INTO app_settings (id, plan_standard_bytes, plan_pro_bytes, plan_max_bytes) VALUES ('default', ?, ?, ?)").run(3 * GIB, 8 * GIB, 20 * GIB);
	sqlite.prepare("INSERT INTO users (id, email, password_hash, name, storage_plan, storage_limit_bytes, created_at) VALUES (?, ?, 'x', 'User', 'standard', NULL, ?)").run("usr-a", "a@example.com", now);
	sqlite.prepare("INSERT INTO users (id, email, password_hash, name, storage_plan, storage_limit_bytes, created_at) VALUES (?, ?, 'x', 'User B', 'standard', ?, ?)").run("usr-b", "b@example.com", 12 * GIB, now);

	const configured = await quota.getConfiguredPlanLimits(db);
	assert.equal(configured.standard, 3 * GIB);
	assert.equal(configured.pro, 8 * GIB);
	assert.equal(configured.max, 20 * GIB);

	// usr-a uses configured standard limit (3 GB)
	assert.equal(await quota.getAccountStorageLimit(db, "usr-a"), 3 * GIB);
	// usr-b uses per-email custom override (12 GB)
	assert.equal(await quota.getAccountStorageLimit(db, "usr-b"), 12 * GIB);

	// Domain admin cannot set custom bytes higher than configured domain plan, primary admin can
	assert.equal(plans.canActorSetStorageLimitBytes(false, 4 * GIB, "standard", configured), false);
	assert.equal(plans.canActorSetStorageLimitBytes(false, 3 * GIB, "standard", configured), true);
	assert.equal(plans.canActorSetStorageLimitBytes(true, 12 * GIB, "standard", configured), true);
	sqlite.close();
});
