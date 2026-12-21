import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { loadApp } = await import(pathToFileURL(join(root, "tests/helpers/real-db.mjs")).href);

const { app, newDatabase } = await loadApp(
	"smtp-settings",
	`
		export {
			validateSmtpInput,
			maskSmtpUrl,
			isValidSmtpUrl,
			sealSmtpSecret,
			openSmtpSecret,
			saveStoredSmtpConfig,
			loadStoredSmtpConfig,
			clearStoredSmtpConfig,
			getPublicSmtpSettings,
			resolvePasswordForTest,
			applyRuntimeSmtpConfig,
		} from "./src/lib/smtp-settings.ts";
	`,
);

test("validateSmtpInput validates host, port, security, and smtpUrl", () => {
	const ok = app.validateSmtpInput({
		host: " smtp.example.com ",
		port: "587",
		security: "STARTTLS",
		username: " user@example.com ",
		password: "secret",
		smtpUrl: "smtp://172.18.0.1:2525",
	});
	assert.equal(ok.ok, true);
	assert.deepEqual(ok.value, {
		host: "smtp.example.com",
		port: 587,
		security: "starttls",
		username: "user@example.com",
		password: "secret",
		smtpUrl: "smtp://172.18.0.1:2525",
	});

	assert.equal(app.validateSmtpInput({ host: "http://smtp.example.com" }).ok, false);
	assert.equal(app.validateSmtpInput({ host: "smtp.example.com", port: 70000 }).ok, false);
	assert.equal(app.validateSmtpInput({ host: "smtp.example.com", security: "invalid" }).ok, false);
	assert.equal(app.validateSmtpInput({ host: "smtp.example.com", smtpUrl: "http://not-smtp" }).ok, false);

	const cleared = app.validateSmtpInput({ host: "172.18.0.1", port: 2525, security: "none", clearPassword: true });
	assert.equal(cleared.ok, true);
	assert.equal(cleared.value.password, null);
});

test("maskSmtpUrl masks embedded password and leaves plain URL intact", () => {
	assert.deepEqual(app.maskSmtpUrl("smtp://172.18.0.1:2525"), {
		url: "smtp://172.18.0.1:2525",
		hasPassword: false,
	});
	const masked = app.maskSmtpUrl("smtps://alice:super-secret@smtp.example.com:465");
	assert.equal(masked.hasPassword, true);
	assert.equal(masked.url.includes("super-secret"), false);
	assert.equal(masked.url.includes("********"), true);
});

test("sealSmtpSecret encrypts when LBKMAIL_ENCRYPTION_KEY is set and falls back otherwise", async () => {
	const plainEnv = {};
	assert.equal(await app.sealSmtpSecret(plainEnv, "my-pass"), "my-pass");
	assert.equal(await app.openSmtpSecret(plainEnv, "my-pass"), "my-pass");

	const encEnv = { LBKMAIL_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef" };
	const sealed = await app.sealSmtpSecret(encEnv, "my-pass");
	assert.ok(sealed.startsWith("enc1."));
	assert.equal(sealed.includes("my-pass"), false);
	assert.equal(await app.openSmtpSecret(encEnv, sealed), "my-pass");

	await assert.rejects(() => app.openSmtpSecret({ LBKMAIL_ENCRYPTION_KEY: "different-key-different-key-1234" }, sealed));
});

test("DB round-trip saves, masks, preserves, clears, and resets SMTP settings", async (t) => {
	const { env: dbEnv } = await newDatabase(t);
	const env = {
		...dbEnv,
		LBKMAIL_ENCRYPTION_KEY: "abcdef0123456789abcdef0123456789",
	};

	const empty = await app.getPublicSmtpSettings(env);
	assert.equal(empty.source, "none");
	assert.equal(empty.configured, false);

	await app.saveStoredSmtpConfig(env, {
		host: "smtp.example.com",
		port: 587,
		security: "starttls",
		username: "mailer",
		password: "top-secret-password",
		smtpUrl: "smtp://mailer:url-secret@smtp.example.com:587",
	});

	const pub = await app.getPublicSmtpSettings(env);
	assert.equal(pub.source, "saved");
	assert.equal(pub.configured, true);
	assert.equal(pub.host, "smtp.example.com");
	assert.equal(pub.port, 587);
	assert.equal(pub.security, "starttls");
	assert.equal(pub.username, "mailer");
	assert.equal(pub.hasPassword, true);
	assert.equal(pub.passwordSource, "saved");
	assert.equal(pub.encrypted, true);
	assert.equal(pub.hasSmtpUrlPassword, true);
	assert.equal(pub.smtpUrl.includes("url-secret"), false);

	// Updating without password or with masked smtpUrl preserves both saved secrets.
	await app.saveStoredSmtpConfig(env, {
		host: "smtp2.example.com",
		port: 465,
		security: "tls",
		username: "mailer",
		password: undefined,
		smtpUrl: pub.smtpUrl,
	});
	const loaded = await app.loadStoredSmtpConfig(env);
	assert.equal(loaded.host, "smtp2.example.com");
	assert.equal(loaded.password, "top-secret-password");
	assert.equal(loaded.smtpUrl, "smtp://mailer:url-secret@smtp.example.com:587");
	assert.equal(await app.resolvePasswordForTest(env, {}), "top-secret-password");
	assert.equal(await app.resolvePasswordForTest(env, { password: "override" }), "override");
	assert.equal(await app.resolvePasswordForTest(env, { clearPassword: true }), undefined);

	// Explicitly clearing password removes it.
	await app.saveStoredSmtpConfig(env, {
		host: "172.18.0.1",
		port: 2525,
		security: "none",
		username: null,
		password: null,
		smtpUrl: null,
	});
	const cleared = await app.getPublicSmtpSettings(env);
	assert.equal(cleared.hasPassword, false);
	assert.equal(cleared.smtpUrlSource, "none");

	// Resetting removes the DB override completely.
	await app.clearStoredSmtpConfig(env);
	const reset = await app.getPublicSmtpSettings(env);
	assert.equal(reset.source, "none");
});

test("applyRuntimeSmtpConfig updates node env and reconfigures live mailer", () => {
	let reconfigured = null;
	const prevNodeEnv = globalThis.__lbkmailNodeEnv;
	const mockEnv = {
		EMAIL: {
			reconfigure(cfg) {
				reconfigured = cfg;
			},
		},
	};
	globalThis.__lbkmailNodeEnv = mockEnv;
	try {
		app.applyRuntimeSmtpConfig({
			host: "172.18.0.1",
			port: 2525,
			security: "none",
			username: "",
			password: "",
			smtpUrl: "smtp://172.18.0.1:2525",
		});
		assert.equal(mockEnv.SMTP_HOST, "172.18.0.1");
		assert.equal(mockEnv.SMTP_PORT, "2525");
		assert.equal(mockEnv.SMTP_SECURITY, "none");
		assert.deepEqual(reconfigured, { kind: "smtp", url: "smtp://172.18.0.1:2525" });

		app.applyRuntimeSmtpConfig(null);
		assert.equal(mockEnv.SMTP_HOST, process.env.SMTP_HOST);
		assert.deepEqual(reconfigured, process.env.SMTP_URL ? { kind: "smtp", url: process.env.SMTP_URL } : { kind: "none" });
	} finally {
		globalThis.__lbkmailNodeEnv = prevNodeEnv;
	}
});
