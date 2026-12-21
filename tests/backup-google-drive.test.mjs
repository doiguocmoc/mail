import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "tests", ".tmp-backup-google-drive-"));
after(() => rmSync(outDir, { recursive: true, force: true }));

await build({
	stdin: {
		contents: `
			export * from "./src/lib/backups/google-drive.ts";
			export * from "./src/lib/backups/drive-targets.ts";
			export * from "./src/lib/backups/service.ts";
			export * from "./src/lib/backups/runner.ts";
			export { parseBackupSettingsInput } from "./src/app/api/backups/utils.ts";
		`,
		resolveDir: root,
		loader: "ts",
	},
	outfile: join(outDir, "backup-drive.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	logLevel: "silent",
	alias: { "@": join(root, "src") },
	banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
});

const lib = await import(pathToFileURL(join(outDir, "backup-drive.mjs")).href);
const { loadApp } = await import(pathToFileURL(join(root, "tests/helpers/real-db.mjs")).href);
const { memoryBucket } = await import(pathToFileURL(join(root, "tests/helpers/memory-bucket.mjs")).href);
const { app: dbApp, newDatabase } = await loadApp("backup-google-drive-db", `
	export { getBackupSettings, updateBackupSettings, updateBackupGoogleClient, getBackupGoogleClient, pruneLocalBackupsToLimit, createBackupRecord, listBackups } from "./src/lib/backups/service.ts";
	export { createBackupDriveTarget, listBackupDriveTargets, updateBackupDriveTarget, deleteBackupDriveTarget, uploadBackupToDriveTargets, pruneAllDriveTargets, testBackupDriveTarget } from "./src/lib/backups/drive-targets.ts";
	export { deleteExpiredBackups, runDatabaseBackup } from "./src/lib/backups/runner.ts";
`);

const ENV_KEY = "0123456789abcdef0123456789abcdef";

test("parseBackupSettingsInput accepts maxBackups null or 1..3650 and rejects invalid values", () => {
	const base = {
		enabled: true,
		scheduleType: "daily",
		scheduleValue: null,
		retentionEnabled: false,
		retentionDays: 30,
		excludedTableGroups: [],
	};
	assert.equal(lib.parseBackupSettingsInput({ ...base, maxBackups: 5 }).maxBackups, 5);
	assert.equal(lib.parseBackupSettingsInput({ ...base, maxBackups: null }).maxBackups, null);
	assert.equal(lib.parseBackupSettingsInput({ ...base, maxBackups: "" }).maxBackups, null);
	assert.equal(lib.parseBackupSettingsInput({ ...base, maxBackups: 0 }), null);
	assert.equal(lib.parseBackupSettingsInput({ ...base, maxBackups: -1 }), null);
	assert.equal(lib.parseBackupSettingsInput({ ...base, maxBackups: 1.5 }), null);
	assert.equal(lib.parseBackupSettingsInput({ ...base, maxBackups: 3651 }), null);
	assert.equal(lib.parseBackupSettingsInput(base).storageTarget, "vps");
	assert.equal(lib.parseBackupSettingsInput({ ...base, storageTarget: "vps" }).storageTarget, "vps");
	assert.equal(lib.parseBackupSettingsInput({ ...base, storageTarget: "google_drive" }).storageTarget, "google_drive");
	assert.equal(lib.parseBackupSettingsInput({ ...base, storageTarget: "both" }), null);
	assert.equal(lib.parseBackupSettingsInput({ ...base, storageTarget: "s3" }), null);
});

test("Google credentials are sealed with LBKMAIL_ENCRYPTION_KEY and round-trip", async () => {
	const env = { LBKMAIL_ENCRYPTION_KEY: ENV_KEY };
	const creds = { clientId: "cid", clientSecret: "csecret", refreshToken: "rt", email: "a@example.test" };
	const sealed = await lib.sealDriveCredentials(env, creds, "backup-drive:t1");
	assert.ok(sealed.startsWith("v1."));
	assert.ok(!sealed.includes("csecret"));
	assert.ok(!sealed.includes("refreshToken"));
	const opened = await lib.openDriveCredentials(env, sealed, "backup-drive:t1");
	assert.deepEqual(opened, creds);
	// Wrong context fails decryption.
	await assert.rejects(lib.openDriveCredentials(env, sealed, "backup-drive:t2"), /cannot be decrypted/);
	// No key: plain JSON round-trip.
	const plainEnv = {};
	const plain = await lib.sealDriveCredentials(plainEnv, creds, "ctx");
	assert.deepEqual(await lib.openDriveCredentials(plainEnv, plain, "ctx"), creds);
});

test("parseDriveFolderId reads folder URLs, ?id= links, raw ids and defaults to root", () => {
	assert.equal(lib.parseDriveFolderId(""), "root");
	assert.equal(lib.parseDriveFolderId("https://drive.google.com/drive/folders/abc_123-XYZ?usp=sharing"), "abc_123-XYZ");
	assert.equal(lib.parseDriveFolderId("https://drive.google.com/open?id=folderID99"), "folderID99");
	assert.equal(lib.parseDriveFolderId("folderID99"), "folderID99");
	assert.equal(lib.parseDriveFolderId("https://example.com/not-drive"), "root");
});

test("buildGoogleAuthorizeUrl requests offline Drive access with state", () => {
	const url = new URL(lib.buildGoogleAuthorizeUrl({ clientId: "cid", redirectUri: "https://mail.test/api/backups/drive/oauth/callback", state: "s1", loginHint: "a@b.test" }));
	assert.equal(url.origin + url.pathname, lib.GOOGLE_AUTH_URL);
	assert.equal(url.searchParams.get("client_id"), "cid");
	assert.equal(url.searchParams.get("redirect_uri"), "https://mail.test/api/backups/drive/oauth/callback");
	assert.equal(url.searchParams.get("access_type"), "offline");
	assert.equal(url.searchParams.get("prompt"), "consent");
	assert.equal(url.searchParams.get("state"), "s1");
	assert.equal(lib.GOOGLE_DRIVE_SCOPE, "https://www.googleapis.com/auth/drive.file");
	assert.equal(url.searchParams.get("scope"), lib.GOOGLE_DRIVE_SCOPE);
});

	test("uploadDriveFile sends multipart for small files and resumable multi-chunk (HTTP 308) for large ones", async () => {
	const originalFetch = globalThis.fetch;
	try {
		const requests = [];
		globalThis.fetch = async (input, init = {}) => {
			const url = String(input);
			requests.push({ url, method: init.method, headers: init.headers, body: init.body });
			if (url.includes("uploadType=resumable")) {
				return new Response(null, { status: 200, headers: { location: "https://upload.session/xyz" } });
			}
			if (url === "https://upload.session/xyz") {
				const range = init.headers?.["Content-Range"] ?? "";
				if (!range.endsWith(`/${9 * 1024 * 1024}`)) {
					return Response.json({ id: "file-large", name: "big.json" });
				}
				return range.startsWith("bytes 0-")
					? new Response(null, { status: 308 })
					: Response.json({ id: "file-large", name: "big.json" });
			}
			return Response.json({ id: "file-small", name: "small.json" });
		};
		const small = new TextEncoder().encode('{"a":1}');
		const uploadedSmall = await lib.uploadDriveFile("tok", "folder1", "small.json", small, { appProperties: { backupSource: "lbkmail" } });
		assert.equal(uploadedSmall.id, "file-small");
		assert.match(requests[0].headers["Content-Type"], /^multipart\/related; boundary=/);
		assert.match(requests[0].url, /uploadType=multipart/);
		assert.match(requests[0].url, /supportsAllDrives=true/);

		// 9 MB spans 2 resumable chunks (8 MB -> 308, 1 MB -> 200).
		const large = new Uint8Array(9 * 1024 * 1024);
		const uploadedLarge = await lib.uploadDriveFile("tok", "folder1", "big.json", large);
		assert.equal(uploadedLarge.id, "file-large");
		const session = requests.find((item) => item.url.includes("uploadType=resumable"));
		assert.ok(session);
		assert.equal(session.headers["X-Upload-Content-Length"], String(large.byteLength));
		const puts = requests.filter((item) => item.url === "https://upload.session/xyz");
		assert.equal(puts.length, 2);
		assert.equal(puts[0].method, "PUT");
		assert.equal(puts[1].headers["Content-Range"], `bytes ${8 * 1024 * 1024}-${9 * 1024 * 1024 - 1}/${9 * 1024 * 1024}`);
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("testDriveFolderAccess rejects non-folder IDs and supportsAllDrives is sent", async () => {
	const originalFetch = globalThis.fetch;
	try {
		let seenUrl = "";
		globalThis.fetch = async (input) => {
			seenUrl = String(input);
			return Response.json({ id: "file1", name: "report.pdf", mimeType: "application/pdf", trashed: false });
		};
		await assert.rejects(lib.testDriveFolderAccess("tok", "file1"), /not a folder/);
		assert.match(seenUrl, /supportsAllDrives=true/);

		globalThis.fetch = async () => Response.json({ id: "dir1", name: "Backups", mimeType: "application/vnd.google-apps.folder", trashed: false });
		const folder = await lib.testDriveFolderAccess("tok", "dir1");
		assert.deepEqual(folder, { id: "dir1", name: "Backups" });
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("ensureDriveSubfolder escapes backslashes and quotes and enables Shared Drives", async () => {
	const originalFetch = globalThis.fetch;
	try {
		let seenUrl = "";
		globalThis.fetch = async (input) => {
			seenUrl = String(input);
			return Response.json({ files: [{ id: "sub1", name: "a\\b'c" }] });
		};
		const id = await lib.ensureDriveSubfolder("tok", "parent1", "a\\b'c");
		assert.equal(id, "sub1");
		const parsed = new URL(seenUrl);
		assert.equal(parsed.searchParams.get("supportsAllDrives"), "true");
		assert.equal(parsed.searchParams.get("includeItemsFromAllDrives"), "true");
		assert.match(parsed.searchParams.get("q") ?? "", /name = 'a\\\\b\\'c'/);
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("pruneDriveBackups keeps the newest N LBK Mail backups and deletes older ones only", async () => {
	const originalFetch = globalThis.fetch;
	try {
		const deleted = [];
		const files = [
			{ id: "f4", name: "lbkmail-2026-12-19T02-00-00-000Z.json", mimeType: "application/json", createdTime: "2026-12-19T02:00:00.000Z", appProperties: { backupSource: "lbkmail" } },
			{ id: "f3", name: "lbkmail-2026-12-18T02-00-00-000Z.json", mimeType: "application/json", createdTime: "2026-12-18T02:00:00.000Z" },
			{ id: "other", name: "notes.txt", mimeType: "text/plain", createdTime: "2026-12-20T00:00:00.000Z" },
			{ id: "f2", name: "lbkmail-2026-12-17T02-00-00-000Z.json", mimeType: "application/json", createdTime: "2026-12-17T02:00:00.000Z" },
			{ id: "f1", name: "lbkmail-2026-12-16T02-00-00-000Z.json", mimeType: "application/json", createdTime: "2026-12-16T02:00:00.000Z" },
		];
		globalThis.fetch = async (input, init = {}) => {
			const url = String(input);
			if (init.method === "DELETE") {
				const parsed = new URL(url);
				assert.equal(parsed.searchParams.get("supportsAllDrives"), "true");
				deleted.push(parsed.pathname.split("/").pop());
				return new Response(null, { status: 204 });
			}
			return Response.json({ files });
		};
		const count = await lib.pruneDriveBackups("tok", "folder1", 2);
		assert.equal(count, 2);
		assert.deepEqual(deleted.sort(), ["f1", "f2"]);
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("saving maxBackups trims only completed local backups beyond the limit", async (t) => {
	const { env, sqlite } = await newDatabase(t);
	env.BUCKET = memoryBucket();
	env.LBKMAIL_ENCRYPTION_KEY = ENV_KEY;
	for (let i = 1; i <= 5; i += 1) {
		sqlite.prepare("INSERT INTO backups (id, status, trigger, r2_key, filename, created_at) VALUES (?, 'completed', 'manual', ?, ?, ?)").run(`b${i}`, `backups/database/b${i}/lbkmail-${i}.json`, `lbkmail-${i}.json`, i * 1000);
		env.BUCKET.objects.set(`backups/database/b${i}/lbkmail-${i}.json`, { bytes: new Uint8Array([i]) });
	}
	// Newer failed rows must not displace valid completed backups.
	sqlite.prepare("INSERT INTO backups (id, status, trigger, r2_key, filename, created_at) VALUES ('f1', 'failed', 'manual', NULL, NULL, 9000)").run();
	sqlite.prepare("INSERT INTO backups (id, status, trigger, r2_key, filename, created_at) VALUES ('f2', 'failed', 'manual', NULL, NULL, 10000)").run();
	await dbApp.updateBackupSettings(env, {
		enabled: true,
		scheduleType: "daily",
		scheduleValue: null,
		retentionEnabled: false,
		retentionDays: 30,
		maxBackups: 2,
		excludedTableGroups: [],
	});
	const remainingCompleted = sqlite.prepare("SELECT id FROM backups WHERE status = 'completed' ORDER BY created_at DESC").all().map((row) => row.id);
	assert.deepEqual(remainingCompleted, ["b5", "b4"]);
	assert.equal(env.BUCKET.objects.size, 2);
	assert.equal((await dbApp.getBackupSettings(env)).maxBackups, 2);
});

test("pruneAllDriveTargets preserves previous upload error status", async (t) => {
	const { env, sqlite } = await newDatabase(t);
	env.LBKMAIL_ENCRYPTION_KEY = ENV_KEY;
	const creds = { clientId: "cid", clientSecret: "sec", refreshToken: "rt", accessToken: "at", accessTokenExpiresAt: Date.now() + 3600_000, email: "owner@example.test" };
	const target = await dbApp.createBackupDriveTarget(env, { name: "Drive Err", accountEmail: creds.email, folderId: "root", subfolder: null, credentials: creds });
	sqlite.prepare("UPDATE backup_drive_targets SET last_status = 'error', last_error = 'upload failed earlier' WHERE id = ?").run(target.id);
	const originalFetch = globalThis.fetch;
	try {
		globalThis.fetch = async () => Response.json({ files: [] });
		await dbApp.pruneAllDriveTargets(env, 2);
		const [after] = await dbApp.listBackupDriveTargets(env);
		assert.equal(after.lastStatus, "error");
		assert.equal(after.lastError, "upload failed earlier");
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("Google OAuth client secret is sealed in storage and returned decrypted for the server", async (t) => {
	const { env, sqlite } = await newDatabase(t);
	env.LBKMAIL_ENCRYPTION_KEY = ENV_KEY;
	await dbApp.updateBackupGoogleClient(env, { clientId: "cid.apps.googleusercontent.com", clientSecret: "GOCSPX-secret" });
	const stored = sqlite.prepare("SELECT google_client_id, google_client_secret FROM backup_settings WHERE id = 'default'").get();
	assert.equal(stored.google_client_id, "cid.apps.googleusercontent.com");
	assert.ok(stored.google_client_secret.startsWith("enc1."));
	const client = await dbApp.getBackupGoogleClient(env);
	assert.equal(client.clientId, "cid.apps.googleusercontent.com");
	assert.equal(client.clientSecret, "GOCSPX-secret");
});

test("Drive targets CRUD keeps credentials out of the public list and enforces uploads", async (t) => {
	const { env } = await newDatabase(t);
	env.BUCKET = memoryBucket();
	env.LBKMAIL_ENCRYPTION_KEY = ENV_KEY;
	const creds = { clientId: "cid", clientSecret: "sec", refreshToken: "rt", accessToken: "at", accessTokenExpiresAt: Date.now() + 3600_000, email: "owner@example.test" };
	const target = await dbApp.createBackupDriveTarget(env, { name: "Drive 1", accountEmail: creds.email, folderId: "root", subfolder: "LBK Mail Backups", credentials: creds });
	assert.equal(target.name, "Drive 1");
	assert.ok(!("credentials" in target));
	const list = await dbApp.listBackupDriveTargets(env);
	assert.equal(list.length, 1);
	const updated = await dbApp.updateBackupDriveTarget(env, target.id, { enabled: false, name: "Drive Renamed" });
	assert.equal(updated.enabled, false);
	assert.equal(updated.name, "Drive Renamed");

	const originalFetch = globalThis.fetch;
	try {
		const calls = [];
		globalThis.fetch = async (input, init = {}) => {
			const url = String(input);
			calls.push({ url, method: init.method || "GET" });
			if (url.includes("/upload/drive/v3/files")) return Response.json({ id: "uploaded-1", name: "lbkmail-test.json" });
			if (url.includes("/drive/v3/files?")) {
				const decoded = decodeURIComponent(url.replace(/\+/g, " "));
				if (decoded.includes("mimeType = 'application/vnd.google-apps.folder'")) return Response.json({ files: [{ id: "subfolder-1", name: "LBK Mail Backups" }] });
				return Response.json({ files: [] });
			}
			if (url.includes("oauth2/v3/userinfo")) return Response.json({ email: "owner@example.test" });
			return Response.json({});
		};
		await dbApp.updateBackupDriveTarget(env, target.id, { enabled: true });
		const bytes = new TextEncoder().encode('{"format":"lbkmail-database-backup"}');
		await dbApp.uploadBackupToDriveTargets(env, {
			backupId: "bak1",
			filename: "lbkmail-test.json",
			maxBackups: 1,
			loadBytes: async () => bytes,
		});
		assert.ok(calls.some((call) => call.url.includes("/upload/drive/v3/files") && call.method === "POST"));
		const after = await dbApp.listBackupDriveTargets(env);
		assert.equal(after[0].lastStatus, "ok");
		assert.equal(after[0].lastError, null);
		assert.equal(await dbApp.deleteBackupDriveTarget(env, target.id), true);
		assert.equal((await dbApp.listBackupDriveTargets(env)).length, 0);
	} finally {
		globalThis.fetch = originalFetch;
	}
});

// Keep readFileSync referenced for parity with other test files if unused.
void readFileSync;

test("runDatabaseBackup stores only on VPS when storageTarget is vps", async (t) => {
	const { env, sqlite } = await newDatabase(t);
	env.BUCKET = memoryBucket();
	env.LBKMAIL_ENCRYPTION_KEY = ENV_KEY;
	const creds = { clientId: "cid", clientSecret: "sec", refreshToken: "rt", accessToken: "at", accessTokenExpiresAt: Date.now() + 3600_000, email: "owner@example.test" };
	await dbApp.createBackupDriveTarget(env, { name: "Drive VPS Test", accountEmail: creds.email, folderId: "root", subfolder: "LBK Mail Backups", credentials: creds });
	await dbApp.updateBackupSettings(env, {
		enabled: true,
		scheduleType: "daily",
		scheduleValue: null,
		retentionEnabled: false,
		retentionDays: 30,
		maxBackups: null,
		storageTarget: "vps",
		excludedTableGroups: ["mail", "automation", "assistant", "drive"],
	});
	const originalFetch = globalThis.fetch;
	let driveCalled = false;
	try {
		globalThis.fetch = async (input) => {
			if (String(input).includes("googleapis.com")) driveCalled = true;
			return Response.json({});
		};
		const backupId = await dbApp.createBackupRecord(env, "manual");
		await dbApp.runDatabaseBackup(env, backupId);
		const row = sqlite.prepare("SELECT status, r2_key FROM backups WHERE id = ?").get(backupId);
		assert.equal(row.status, "completed");
		assert.ok(row.r2_key);
		assert.equal(driveCalled, false);
		assert.equal(env.BUCKET.objects.size, 1);
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("runDatabaseBackup stores only on Google Drive and removes the VPS copy when storageTarget is google_drive", async (t) => {
	const { env, sqlite } = await newDatabase(t);
	env.BUCKET = memoryBucket();
	env.LBKMAIL_ENCRYPTION_KEY = ENV_KEY;
	await dbApp.updateBackupSettings(env, {
		enabled: true,
		scheduleType: "daily",
		scheduleValue: null,
		retentionEnabled: false,
		retentionDays: 30,
		maxBackups: 3,
		storageTarget: "google_drive",
		excludedTableGroups: ["mail", "automation", "assistant", "drive"],
	});
	// Without an enabled Drive target, backup fails cleanly and leaves no file on VPS.
	const failedId = await dbApp.createBackupRecord(env, "manual");
	await assert.rejects(dbApp.runDatabaseBackup(env, failedId), /No Google Drive connection is enabled/);
	assert.equal(sqlite.prepare("SELECT status FROM backups WHERE id = ?").get(failedId).status, "failed");
	assert.equal(env.BUCKET.objects.size, 0);

	// With an enabled Drive target, backup uploads to Drive and removes the temporary VPS object.
	const creds = { clientId: "cid", clientSecret: "sec", refreshToken: "rt", accessToken: "at", accessTokenExpiresAt: Date.now() + 3600_000, email: "owner@example.test" };
	await dbApp.createBackupDriveTarget(env, { name: "Drive Only Test", accountEmail: creds.email, folderId: "root", subfolder: "LBK Mail Backups", credentials: creds });
	const originalFetch = globalThis.fetch;
	let uploaded = false;
	try {
		globalThis.fetch = async (input, init = {}) => {
			const url = String(input);
			if (url.includes("/upload/drive/v3/files") && init.method === "POST") {
				uploaded = true;
				return Response.json({ id: "uploaded-only-1", name: "lbkmail-test.json" });
			}
			if (url.includes("/drive/v3/files?")) {
				const decoded = decodeURIComponent(url.replace(/\+/g, " "));
				if (decoded.includes("mimeType = 'application/vnd.google-apps.folder'")) return Response.json({ files: [{ id: "subfolder-1", name: "LBK Mail Backups" }] });
				return Response.json({ files: [] });
			}
			return Response.json({});
		};
		const backupId = await dbApp.createBackupRecord(env, "manual");
		await dbApp.runDatabaseBackup(env, backupId);
		const row = sqlite.prepare("SELECT status, r2_key, error FROM backups WHERE id = ?").get(backupId);
		assert.equal(row.status, "completed");
		assert.equal(row.r2_key, null);
		assert.equal(row.error, null);
		assert.equal(uploaded, true);
		assert.equal(env.BUCKET.objects.size, 0);
	} finally {
		globalThis.fetch = originalFetch;
	}

	// If all Drive uploads fail, mark backup failed and clean up the temporary VPS copy.
	try {
		globalThis.fetch = async () => new Response("drive down", { status: 500 });
		const failUploadId = await dbApp.createBackupRecord(env, "manual");
		await assert.rejects(dbApp.runDatabaseBackup(env, failUploadId), /Drive Only Test/);
		const row = sqlite.prepare("SELECT status, r2_key FROM backups WHERE id = ?").get(failUploadId);
		assert.equal(row.status, "failed");
		assert.equal(row.r2_key, null);
		assert.equal(env.BUCKET.objects.size, 0);
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("updateBackupSettings does not prune local backups when storageTarget is google_drive", async (t) => {
	const { env, sqlite } = await newDatabase(t);
	env.BUCKET = memoryBucket();
	env.LBKMAIL_ENCRYPTION_KEY = ENV_KEY;
	for (let i = 1; i <= 3; i += 1) {
		sqlite.prepare("INSERT INTO backups (id, status, trigger, r2_key, filename, created_at) VALUES (?, 'completed', 'manual', ?, ?, ?)").run(`l${i}`, `backups/database/l${i}/lbkmail-${i}.json`, `lbkmail-${i}.json`, i * 1000);
		env.BUCKET.objects.set(`backups/database/l${i}/lbkmail-${i}.json`, { bytes: new Uint8Array([i]) });
	}
	await dbApp.updateBackupSettings(env, {
		enabled: true,
		scheduleType: "daily",
		scheduleValue: null,
		retentionEnabled: false,
		retentionDays: 30,
		maxBackups: 1,
		storageTarget: "google_drive",
		excludedTableGroups: [],
	});
	assert.equal((await dbApp.getBackupSettings(env)).storageTarget, "google_drive");
	assert.equal(env.BUCKET.objects.size, 3);
});

test("deleteExpiredBackups ignores legacy retentionDays and enforces only maxBackups", async (t) => {
	const { env, sqlite } = await newDatabase(t);
	env.BUCKET = memoryBucket();
	env.LBKMAIL_ENCRYPTION_KEY = ENV_KEY;
	const old = Date.now() - 30 * 86_400_000;
	for (let i = 1; i <= 3; i += 1) {
		sqlite.prepare("INSERT INTO backups (id, status, trigger, r2_key, filename, created_at) VALUES (?, 'completed', 'scheduled', ?, ?, ?)").run(`old${i}`, `backups/database/old${i}/lbkmail-${i}.json`, `lbkmail-${i}.json`, old + i * 1000);
		env.BUCKET.objects.set(`backups/database/old${i}/lbkmail-${i}.json`, { bytes: new Uint8Array([i]) });
	}
	await dbApp.updateBackupSettings(env, {
		enabled: true,
		scheduleType: "weekly",
		scheduleValue: 1,
		retentionEnabled: true,
		retentionDays: 7,
		maxBackups: 2,
		storageTarget: "vps",
		excludedTableGroups: [],
	});
	const removed = await dbApp.deleteExpiredBackups(env);
	assert.equal(removed, 0); // already pruned to 2 on save; legacy 7-day rule must not drop the remaining 2
	const remaining = sqlite.prepare("SELECT id FROM backups WHERE status = 'completed' ORDER BY created_at DESC").all().map((row) => row.id);
	assert.deepEqual(remaining, ["old3", "old2"]);
	assert.equal(env.BUCKET.objects.size, 2);
});
