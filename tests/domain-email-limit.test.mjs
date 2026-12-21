import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "tests", ".tmp-domain-email-limit-"));
after(() => rmSync(outDir, { recursive: true, force: true }));

await build({
	entryPoints: {
		emailLimit: join(root, "src/lib/domains/email-limit.ts"),
		validators: join(root, "src/lib/validators.ts"),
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
const emailLimit = await load("emailLimit");
const validators = await load("validators");
const schema = await load("schema");

test("maxMailboxes validation and parsing", () => {
	assert.equal(emailLimit.DEFAULT_DOMAIN_MAX_MAILBOXES, 10);
	assert.equal(emailLimit.isValidMaxMailboxes(null), true);
	assert.equal(emailLimit.isValidMaxMailboxes(1), true);
	assert.equal(emailLimit.isValidMaxMailboxes(50), true);
	assert.equal(emailLimit.isValidMaxMailboxes(0), false);
	assert.equal(emailLimit.isValidMaxMailboxes(-3), false);
	assert.equal(emailLimit.isValidMaxMailboxes(2.5), false);
	assert.equal(emailLimit.isValidMaxMailboxes(1_000_001), false);
	assert.equal(emailLimit.isValidMaxMailboxes("5"), false);

	assert.deepEqual(emailLimit.parseMaxMailboxesInput(""), { ok: true, value: null });
	assert.deepEqual(emailLimit.parseMaxMailboxesInput("   "), { ok: true, value: null });
	assert.deepEqual(emailLimit.parseMaxMailboxesInput("10"), { ok: true, value: 10 });
	assert.deepEqual(emailLimit.parseMaxMailboxesInput("0"), { ok: false });
	assert.deepEqual(emailLimit.parseMaxMailboxesInput("-1"), { ok: false });
	assert.deepEqual(emailLimit.parseMaxMailboxesInput("1.5"), { ok: false });
	assert.deepEqual(emailLimit.parseMaxMailboxesInput("abc"), { ok: false });

	assert.equal(validators.addDomainSchema.safeParse({ hostname: "example.com", maxMailboxes: 5 }).success, true);
	assert.equal(validators.addDomainSchema.safeParse({ hostname: "example.com", maxMailboxes: null }).success, true);
	assert.equal(validators.addDomainSchema.safeParse({ hostname: "example.com", maxMailboxes: 0 }).success, false);
	assert.equal(validators.addDomainSchema.safeParse({ hostname: "example.com", maxMailboxes: 1.2 }).success, false);

	assert.deepEqual(emailLimit.getDomainEmailQuota(1, 10), { used: 1, limit: 10, remaining: 9, atLimit: false, percent: 10 });
	assert.deepEqual(emailLimit.getDomainEmailQuota(10, 10), { used: 10, limit: 10, remaining: 0, atLimit: true, percent: 100 });
	assert.deepEqual(emailLimit.getDomainEmailQuota(12, 10), { used: 12, limit: 10, remaining: 0, atLimit: true, percent: 100 });
	assert.deepEqual(emailLimit.getDomainEmailQuota(3, null), { used: 3, limit: null, remaining: null, atLimit: false, percent: null });
	assert.deepEqual(emailLimit.getDomainEmailQuota(-2, 5), { used: 0, limit: 5, remaining: 5, atLimit: false, percent: 0 });
});

test("countDomainEmails and checkDomainEmailLimit exclude soft-deleted users", async () => {
	const sqlite = new Database(":memory:");
	sqlite.exec(`
		CREATE TABLE users (
			id text PRIMARY KEY,
			email text NOT NULL,
			password_hash text NOT NULL,
			name text NOT NULL,
			deleted_at integer,
			created_at integer NOT NULL
		);
		CREATE TABLE domains (
			id text PRIMARY KEY,
			user_id text NOT NULL,
			hostname text NOT NULL,
			zone_id text NOT NULL,
			max_mailboxes integer,
			created_at integer NOT NULL
		);
		CREATE TABLE mailboxes (
			id text PRIMARY KEY,
			user_id text NOT NULL,
			domain_id text NOT NULL,
			local_part text NOT NULL,
			created_at integer NOT NULL
		);
	`);
	const db = drizzle(sqlite, { schema });
	const now = Date.now();
	sqlite.prepare("INSERT INTO domains (id, user_id, hostname, zone_id, max_mailboxes, created_at) VALUES (?, ?, ?, ?, ?, ?)").run("dom-1", "u1", "example.com", "manual", 2, now);
	sqlite.prepare("INSERT INTO users (id, email, password_hash, name, deleted_at, created_at) VALUES (?, ?, 'x', ?, ?, ?)").run("u1", "a@example.com", "A", null, now);
	sqlite.prepare("INSERT INTO users (id, email, password_hash, name, deleted_at, created_at) VALUES (?, ?, 'x', ?, ?, ?)").run("u2", "b@example.com", "B", null, now);
	sqlite.prepare("INSERT INTO users (id, email, password_hash, name, deleted_at, created_at) VALUES (?, ?, 'x', ?, ?, ?)").run("u3", "c@example.com", "C", now, now);
	sqlite.prepare("INSERT INTO mailboxes (id, user_id, domain_id, local_part, created_at) VALUES (?, ?, ?, ?, ?)").run("m1", "u1", "dom-1", "a", now);
	sqlite.prepare("INSERT INTO mailboxes (id, user_id, domain_id, local_part, created_at) VALUES (?, ?, ?, ?, ?)").run("m2", "u2", "dom-1", "b", now);
	sqlite.prepare("INSERT INTO mailboxes (id, user_id, domain_id, local_part, created_at) VALUES (?, ?, ?, ?, ?)").run("m3", "u3", "dom-1", "c", now);

	assert.equal(await emailLimit.countDomainEmails(db, "dom-1"), 2);
	const byDomain = await emailLimit.countDomainEmailsByDomain(db, ["dom-1", "dom-missing"]);
	assert.equal(byDomain.get("dom-1"), 2);
	assert.equal(byDomain.get("dom-missing"), undefined);

	const atLimit = await emailLimit.checkDomainEmailLimit(db, "dom-1", 2);
	assert.deepEqual(atLimit, { ok: false, used: 2, limit: 2 });
	assert.match(emailLimit.formatDomainEmailLimitError(atLimit), /2\/2/);

	const underLimit = await emailLimit.checkDomainEmailLimit(db, "dom-1", 3);
	assert.deepEqual(underLimit, { ok: true, used: 2, limit: 3 });

	const unlimited = await emailLimit.checkDomainEmailLimit(db, "dom-1", null);
	assert.deepEqual(unlimited, { ok: true, used: 0, limit: null });

	sqlite.close();
});
