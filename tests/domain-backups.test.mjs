import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "tests", ".tmp-domain-backups-"));
after(() => rmSync(outDir, { recursive: true, force: true }));

const { loadApp } = await import(pathToFileURL(join(root, "tests/helpers/real-db.mjs")).href);
const { app: dbApp, newDatabase } = await loadApp(
	"domain-backups-db",
	`
		export {
			isLbkmailBackupFile,
			isDomainBackupFile,
			safeDomainBackupSlug,
		} from "./src/lib/backups/google-drive.ts";
		export {
			createBackupDriveTarget,
			listBackupDriveTargets,
			listDomainBackupDriveTargets,
			countEnabledBackupDriveTargets,
			countEnabledDomainDriveTargets,
			pruneDomainDriveBackups,
		} from "./src/lib/backups/drive-targets.ts";
		export {
			updateBackupGoogleClient,
		} from "./src/lib/backups/service.ts";
		export {
			parseDomainBackupSettingsInput,
			getDomainBackupSettings,
			updateDomainBackupSettings,
			updateDomainBackupGoogleClient,
			getEffectiveDomainGoogleClient,
			runDomainBackup,
			runScheduledDomainBackups,
		} from "./src/lib/backups/domain-service.ts";
		export { exportDomainBackupBytes } from "./src/lib/backups/domain-export.ts";
	`,
);

const ENV_KEY = "0123456789abcdef0123456789abcdef";

function seedTwoDomains(sqlite) {
	const now = Date.now();
	sqlite.prepare(
		"INSERT INTO users (id, email, password_hash, name, role, is_primary_admin, totp_secret, created_at) VALUES ('u_owner', 'owner@system.test', 'hash_owner', 'Owner', 'admin', 1, 'totp_owner', ?)",
	).run(now);
	sqlite.prepare(
		"INSERT INTO users (id, email, password_hash, name, role, is_primary_admin, totp_secret, created_at) VALUES ('u_a', 'alice@alpha.test', 'secret_hash_a', 'Alice', 'user', 0, 'totp_a', ?)",
	).run(now);
	sqlite.prepare(
		"INSERT INTO users (id, email, password_hash, name, role, is_primary_admin, totp_secret, created_at) VALUES ('u_b', 'bob@beta.test', 'secret_hash_b', 'Bob', 'user', 0, 'totp_b', ?)",
	).run(now);

	sqlite.prepare(
		"INSERT INTO domains (id, user_id, hostname, zone_id, status, created_at) VALUES ('d_alpha', 'u_owner', 'alpha.test', 'manual', 'active', ?)",
	).run(now);
	sqlite.prepare(
		"INSERT INTO domains (id, user_id, hostname, zone_id, status, created_at) VALUES ('d_beta', 'u_owner', 'beta.test', 'manual', 'active', ?)",
	).run(now);

	sqlite.prepare(
		"INSERT INTO mailboxes (id, user_id, domain_id, local_part, created_at) VALUES ('mb_a', 'u_a', 'd_alpha', 'alice', ?)",
	).run(now);
	sqlite.prepare(
		"INSERT INTO mailboxes (id, user_id, domain_id, local_part, created_at) VALUES ('mb_b', 'u_b', 'd_beta', 'bob', ?)",
	).run(now);

	sqlite.prepare(
		"INSERT INTO messages (id, user_id, mailbox_id, direction, from_addr, to_addr, subject, created_at) VALUES ('m_a', 'u_a', 'mb_a', 'inbound', 'x@ext.test', 'alice@alpha.test', 'Alpha Secret', ?)",
	).run(now);
	sqlite.prepare(
		"INSERT INTO messages (id, user_id, mailbox_id, direction, from_addr, to_addr, subject, created_at) VALUES ('m_b', 'u_b', 'mb_b', 'inbound', 'x@ext.test', 'bob@beta.test', 'Beta Secret', ?)",
	).run(now);
}

test("isLbkmailBackupFile and isDomainBackupFile never cross-match", () => {
	const globalFile = {
		id: "g1",
		name: "lbkmail-2026-12-21T02-00-00-000Z.json",
		mimeType: "application/json",
		appProperties: { backupSource: "lbkmail" },
	};
	const alphaFile = {
		id: "a1",
		name: "lbkmail-domain-alpha.test-2026-12-21T02-00-00-000Z.json",
		mimeType: "application/json",
		appProperties: { backupSource: "lbkmail-domain", domainId: "d_alpha" },
	};
	const alphaNoProps = {
		id: "a2",
		name: "lbkmail-domain-alpha.test-2026-12-20T02-00-00-000Z.json",
		mimeType: "application/json",
	};

	assert.equal(dbApp.isLbkmailBackupFile(globalFile), true);
	assert.equal(dbApp.isLbkmailBackupFile(alphaFile), false);
	assert.equal(dbApp.isLbkmailBackupFile(alphaNoProps), false);

	assert.equal(dbApp.isDomainBackupFile(alphaFile, "d_alpha", "alpha.test"), true);
	assert.equal(dbApp.isDomainBackupFile(alphaFile, "d_beta", "beta.test"), false);
	assert.equal(dbApp.isDomainBackupFile(alphaNoProps, "d_alpha", "alpha.test"), true);
	assert.equal(dbApp.isDomainBackupFile(globalFile, "d_alpha", "alpha.test"), false);
});

test("parseDomainBackupSettingsInput validates schedule and maxBackups", () => {
	assert.deepEqual(
		dbApp.parseDomainBackupSettingsInput({ enabled: true, scheduleType: "daily", scheduleValue: null, maxBackups: 5 }),
		{ enabled: true, scheduleType: "daily", scheduleValue: null, maxBackups: 5 },
	);
	assert.equal(
		dbApp.parseDomainBackupSettingsInput({ enabled: true, scheduleType: "weekly", scheduleValue: 3, maxBackups: "" }).maxBackups,
		null,
	);
	assert.equal(dbApp.parseDomainBackupSettingsInput({ enabled: true, scheduleType: "monthly", scheduleValue: 29, maxBackups: 5 }), null);
	assert.equal(dbApp.parseDomainBackupSettingsInput({ enabled: true, scheduleType: "daily", scheduleValue: null, maxBackups: 0 }), null);
});

test("global and per-domain Google Drive targets stay strictly isolated", async (t) => {
	const { env, sqlite } = await newDatabase(t);
	env.LBKMAIL_ENCRYPTION_KEY = ENV_KEY;
	seedTwoDomains(sqlite);

	const creds = { clientId: "cid", clientSecret: "sec", refreshToken: "rt", accessToken: "at", accessTokenExpiresAt: Date.now() + 3600_000, email: "drv@example.test" };
	await dbApp.createBackupDriveTarget(env, { name: "Global Drive", accountEmail: creds.email, folderId: "root", subfolder: null, credentials: creds });
	await dbApp.createBackupDriveTarget(env, { domainId: "d_alpha", name: "Alpha Drive", accountEmail: "alpha@example.test", folderId: "root", subfolder: "Alpha", credentials: creds });
	await dbApp.createBackupDriveTarget(env, { domainId: "d_beta", name: "Beta Drive", accountEmail: "beta@example.test", folderId: "root", subfolder: "Beta", credentials: creds });

	assert.deepEqual((await dbApp.listBackupDriveTargets(env)).map((x) => x.name), ["Global Drive"]);
	assert.deepEqual((await dbApp.listDomainBackupDriveTargets(env, "d_alpha")).map((x) => x.name), ["Alpha Drive"]);
	assert.deepEqual((await dbApp.listDomainBackupDriveTargets(env, "d_beta")).map((x) => x.name), ["Beta Drive"]);
	assert.equal(await dbApp.countEnabledBackupDriveTargets(env), 1);
	assert.equal(await dbApp.countEnabledDomainDriveTargets(env, "d_alpha"), 1);
});

test("exportDomainBackupBytes isolates domain data and omits password/TOTP secrets", async (t) => {
	const { env, sqlite } = await newDatabase(t);
	seedTwoDomains(sqlite);

	const { hostname, bytes } = await dbApp.exportDomainBackupBytes(env, "d_alpha");
	assert.equal(hostname, "alpha.test");
	const text = new TextDecoder().decode(bytes);
	assert.ok(!text.includes("secret_hash_a"));
	assert.ok(!text.includes("totp_a"));
	assert.ok(!text.includes("Beta Secret"));
	assert.ok(!text.includes("bob@beta.test"));

	const doc = JSON.parse(text);
	assert.equal(doc.format, "lbkmail-domain-backup");
	assert.equal(doc.domain.id, "d_alpha");
	assert.deepEqual(doc.tables.domains.map((d) => d.hostname), ["alpha.test"]);
	assert.deepEqual(doc.tables.mailboxes.map((m) => m.id), ["mb_a"]);
	assert.deepEqual(doc.tables.messages.map((m) => m.subject), ["Alpha Secret"]);
	assert.deepEqual(doc.tables.users.map((u) => u.email), ["alice@alpha.test"]);
});

test("getEffectiveDomainGoogleClient prefers domain override and falls back to system OAuth", async (t) => {
	const { env, sqlite } = await newDatabase(t);
	env.LBKMAIL_ENCRYPTION_KEY = ENV_KEY;
	seedTwoDomains(sqlite);

	await dbApp.updateBackupGoogleClient(env, { clientId: "sys-client-id.apps.googleusercontent.com", clientSecret: "sys-secret-123" });
	const fallback = await dbApp.getEffectiveDomainGoogleClient(env, "d_alpha");
	assert.equal(fallback.mode, "system");
	assert.equal(fallback.clientId, "sys-client-id.apps.googleusercontent.com");

	await dbApp.updateDomainBackupGoogleClient(env, "d_alpha", { clientId: "alpha-client-id.apps.googleusercontent.com", clientSecret: "alpha-secret-456" });
	const own = await dbApp.getEffectiveDomainGoogleClient(env, "d_alpha");
	assert.equal(own.mode, "domain");
	assert.equal(own.clientId, "alpha-client-id.apps.googleusercontent.com");
	assert.equal(own.clientSecret, "alpha-secret-456");

	// Beta still inherits system OAuth.
	assert.equal((await dbApp.getEffectiveDomainGoogleClient(env, "d_beta")).mode, "system");

	// Clearing domain override falls back cleanly to system OAuth.
	await dbApp.updateDomainBackupGoogleClient(env, "d_alpha", { clientId: null, clientSecret: null });
	assert.equal((await dbApp.getEffectiveDomainGoogleClient(env, "d_alpha")).mode, "system");
});

test("runDomainBackup uploads only to that domain's Drive and prunes only its old backups", async (t) => {
	const { env, sqlite } = await newDatabase(t);
	env.LBKMAIL_ENCRYPTION_KEY = ENV_KEY;
	seedTwoDomains(sqlite);

	const creds = { clientId: "cid", clientSecret: "sec", refreshToken: "rt", accessToken: "at", accessTokenExpiresAt: Date.now() + 3600_000, email: "alpha@example.test" };
	await dbApp.createBackupDriveTarget(env, { domainId: "d_alpha", name: "Alpha Drive", accountEmail: creds.email, folderId: "root", subfolder: "Alpha Backups", credentials: creds });
	await dbApp.updateDomainBackupSettings(env, "d_alpha", { enabled: true, scheduleType: "daily", scheduleValue: null, maxBackups: 1 });

	const deletedIds = [];
	let uploadedCount = 0;
	const originalFetch = globalThis.fetch;
	try {
		globalThis.fetch = async (input, init = {}) => {
			const url = String(input);
			if (url.includes("/upload/drive/v3/files") && init.method === "POST") {
				uploadedCount += 1;
				return Response.json({ id: "alpha-new", name: "lbkmail-domain-alpha.test-new.json" });
			}
			if (init.method === "DELETE") {
				deletedIds.push(new URL(url).pathname.split("/").pop());
				return new Response(null, { status: 204 });
			}
			if (url.includes("/drive/v3/files?")) {
				const decoded = decodeURIComponent(url.replace(/\+/g, " "));
				if (decoded.includes("mimeType = 'application/vnd.google-apps.folder'")) {
					return Response.json({ files: [{ id: "sub-alpha", name: "Alpha Backups" }] });
				}
				return Response.json({
					files: [
						{ id: "global-keep", name: "lbkmail-2026-12-19.json", mimeType: "application/json", createdTime: "2026-12-19T00:00:00Z", appProperties: { backupSource: "lbkmail" } },
						{ id: "beta-keep", name: "lbkmail-domain-beta.test-2026-12-19.json", mimeType: "application/json", createdTime: "2026-12-19T00:00:00Z", appProperties: { backupSource: "lbkmail-domain", domainId: "d_beta" } },
						{ id: "alpha-new", name: "lbkmail-domain-alpha.test-2026-12-21.json", mimeType: "application/json", createdTime: "2026-12-21T00:00:00Z", appProperties: { backupSource: "lbkmail-domain", domainId: "d_alpha" } },
						{ id: "alpha-old", name: "lbkmail-domain-alpha.test-2026-12-18.json", mimeType: "application/json", createdTime: "2026-12-18T00:00:00Z", appProperties: { backupSource: "lbkmail-domain", domainId: "d_alpha" } },
					],
				});
			}
			return Response.json({});
		};

		const now = new Date("2026-12-21T02:00:00.000Z");
		await dbApp.runScheduledDomainBackups(env, now);
		assert.equal(uploadedCount, 1);
		assert.deepEqual(deletedIds, ["alpha-old"]);

		const settings = await dbApp.getDomainBackupSettings(env, "d_alpha");
		assert.equal(settings.lastStatus, "completed");
		assert.ok(settings.lastFilename.startsWith("lbkmail-domain-alpha.test-"));

		// Running scheduled check again on the same UTC day must skip already-completed domain.
		await dbApp.runScheduledDomainBackups(env, new Date("2026-12-21T02:05:00.000Z"));
		assert.equal(uploadedCount, 1);
	} finally {
		globalThis.fetch = originalFetch;
	}
});
