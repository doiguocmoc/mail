import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createConnection, createServer as createNetServer } from "node:net";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "tests", ".tmp-mail-clients-"));
after(() => rmSync(outDir, { recursive: true, force: true }));

await build({
	entryPoints: {
		imapProto: join(root, "server/runtime/imap-protocol.ts"),
		imapServer: join(root, "server/runtime/imap.ts"),
		config: join(root, "src/lib/mail-clients/config.ts"),
		appPwdUtils: join(root, "src/lib/auth/app-password-utils.ts"),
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
const proto = await load("imapProto");
const imapServer = await load("imapServer");
const config = await load("config");
const appPwdUtils = await load("appPwdUtils");

test("modified UTF-7 round-trips ASCII, ampersand and Vietnamese folder names", () => {
	const cases = ["INBOX", "Sent", "Archive/2026", "R&D", "Công việc", "Hóa đơn & Thuế", "Thư quan trọng"];
	for (const name of cases) {
		const encoded = proto.encodeModifiedUtf7(name);
		assert.equal(proto.decodeModifiedUtf7(encoded), name, name);
		// Must stay pure printable ASCII on the wire.
		assert.ok(/^[\x20-\x7e]*$/.test(encoded), `non-ASCII in ${encoded}`);
	}
	assert.equal(proto.encodeModifiedUtf7("R&D"), "R&-D");
});

test("tokenizeImapArgs handles quoted strings, nested lists and bracketed FETCH sections", () => {
	const tokens = proto.tokenizeImapArgs('1:* (UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT)]<0.1024>) "My Folder"');
	assert.equal(tokens[0], "1:*");
	assert.deepEqual(tokens[1], ["UID", "FLAGS", "BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT)]<0.1024>"]);
	assert.equal(tokens[2], "My Folder");
});

test("matchSequenceSet matches single values, ranges, open-ended * and comma lists", () => {
	assert.equal(proto.matchSequenceSet("1:5", 3, 10), true);
	assert.equal(proto.matchSequenceSet("1:5", 6, 10), false);
	assert.equal(proto.matchSequenceSet("8:*", 10, 10), true);
	assert.equal(proto.matchSequenceSet("8:*", 7, 10), false);
	assert.equal(proto.matchSequenceSet("2,5,9", 5, 10), true);
	assert.equal(proto.matchSequenceSet("2,5,9", 4, 10), false);
	assert.equal(proto.matchSequenceSet("*", 10, 10), true);
	assert.equal(proto.matchSequenceSet("5:2", 3, 10), true);
});

test("parseBodyFetchToken parses PEEK, sections, partials and RFC822 aliases", () => {
	assert.deepEqual(proto.parseBodyFetchToken("BODY.PEEK[]"), {
		rawToken: "BODY[]",
		peek: true,
		section: "",
		partialStart: null,
		partialLength: null,
	});
	assert.deepEqual(proto.parseBodyFetchToken("BODY.PEEK[]<0.65536>"), {
		rawToken: "BODY[]<0>",
		peek: true,
		section: "",
		partialStart: 0,
		partialLength: 65536,
	});
	assert.deepEqual(proto.parseBodyFetchToken("BODY[HEADER.FIELDS (FROM SUBJECT)]"), {
		rawToken: "BODY[HEADER.FIELDS (FROM SUBJECT)]",
		peek: false,
		section: "HEADER.FIELDS (FROM SUBJECT)",
		partialStart: null,
		partialLength: null,
	});
	assert.deepEqual(proto.parseBodyFetchToken("RFC822.HEADER"), {
		rawToken: "RFC822.HEADER",
		peek: true,
		section: "HEADER",
		partialStart: null,
		partialLength: null,
	});
});

test("filterHeaderLines includes and excludes requested headers with folding preserved", () => {
	const raw = Buffer.from(
		"From: Alice <alice@example.com>\r\nSubject: Long\r\n folded subject\r\nX-Custom: secret\r\n\r\nHello body",
		"utf8",
	);
	const { headerText, bodyBuf } = proto.splitRawHeadersAndBody(raw);
	assert.equal(bodyBuf.toString("utf8"), "Hello body");
	const included = proto.filterHeaderLines(headerText, ["from", "subject"], false).toString("utf8");
	assert.ok(included.includes("From: Alice"));
	assert.ok(included.includes("folded subject"));
	assert.ok(!included.includes("X-Custom"));

	const excluded = proto.filterHeaderLines(headerText, ["x-custom"], true).toString("utf8");
	assert.ok(excluded.includes("From: Alice"));
	assert.ok(!excluded.includes("X-Custom"));
});

test("buildEnvelope and buildBodyStructure emit valid RFC 3501 structures", () => {
	const env = proto.buildEnvelope({
		createdAt: new Date("2026-12-21T10:00:00Z"),
		subject: "Hello Outlook",
		fromAddr: '"Alice" <alice@example.com>',
		toAddr: "bob@example.com",
		ccAddr: null,
		bccAddr: null,
		replyTo: null,
		inReplyTo: null,
		providerMessageId: "<msg-1@example.com>",
	});
	assert.ok(env.includes('"Hello Outlook"'));
	assert.ok(env.includes('"Alice" NIL "alice" "example.com"'));
	assert.ok(env.includes('<msg-1@example.com>'));

	const bs = proto.buildBodyStructure(
		{ textBody: "Hi", htmlBody: "<p>Hi</p>" },
		[{ filename: "report.pdf", contentType: "application/pdf", size: 1234, disposition: "attachment", contentId: null }],
		true,
	);
	assert.ok(bs.includes('"ALTERNATIVE"'));
	assert.ok(bs.includes('"APPLICATION" "PDF"'));
	assert.ok(bs.includes('"report.pdf"'));
	assert.ok(bs.includes('"MIXED"'));
});

test("parseImapFlagsList and formatInternalDate behave as expected", () => {
	assert.deepEqual(proto.parseImapFlagsList(["\\Seen", "\\Flagged"]), { read: true, starred: true, draft: false });
	assert.equal(proto.formatInternalDate(new Date("2026-01-05T08:09:10Z")), '" 5-Jan-2026 08:09:10 +0000"');
});

test("mail client config and app password listing restrict scopes to IMAP/SMTP", () => {
	const original = { ...process.env };
	try {
		process.env.MAIL_HOSTNAME = "mail.test.vn";
		delete process.env.IMAP_PORT;
		delete process.env.SUBMISSION_PORT;
		delete process.env.SMTPS_PORT;
		const cfg = config.resolveMailClientServerConfig();
		assert.equal(cfg.imapHost, "mail.test.vn");
		assert.equal(cfg.imapPort, 993);
		assert.equal(cfg.smtpPort, 587);
		assert.equal(cfg.smtpsPort, 465);
		assert.deepEqual(config.enabledMailClientScopes(), ["imap", "submission"]);

		process.env.IMAP_PORT = "0";
		assert.deepEqual(config.enabledMailClientScopes(), ["submission"]);
	} finally {
		for (const k of Object.keys(process.env)) if (!(k in original)) delete process.env[k];
		Object.assign(process.env, original);
	}

	assert.equal(appPwdUtils.isListedAsAppPassword({ kind: "app", scopes: '["imap","submission"]' }), true);
	assert.equal(appPwdUtils.isListedAsAppPassword({ kind: "app", scopes: '["jmap"]' }), false);
	assert.equal(appPwdUtils.isListedAsAppPassword({ kind: "legacy", scopes: '["jmap"]' }), false);
});

test("two-step AUTHENTICATE PLAIN and cancel do not deadlock", async () => {
	const prevInsecure = process.env.MAIL_ALLOW_INSECURE_AUTH;
	process.env.MAIL_ALLOW_INSECURE_AUTH = "1";

	const probe = createNetServer();
	await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
	const { port } = probe.address();
	await new Promise((resolve) => probe.close(resolve));

	// Minimal stub env where DB lookups return empty rows (auth fails cleanly without hanging).
	const stubDb = {
		prepare: () => ({
			bind: () => ({
				all: async () => ({ results: [] }),
				first: async () => null,
				raw: async () => [],
				run: async () => ({ success: true, meta: {} }),
			}),
			all: async () => ({ results: [] }),
			first: async () => null,
			raw: async () => [],
			run: async () => ({ success: true, meta: {} }),
		}),
	};
	const server = imapServer.startImapListener({ DB: stubDb, LBKMAIL_RUNTIME: "node" }, { port, host: "127.0.0.1", tls: null });
	assert.ok(server);
	await new Promise((resolve) => (server.listening ? resolve() : server.once("listening", resolve)));

	const socket = createConnection({ host: "127.0.0.1", port });
	let buf = "";
	const waitFor = (predicate, timeoutMs = 3000) =>
		new Promise((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error(`Timed out waiting in buffer: ${JSON.stringify(buf)}`)), timeoutMs);
			const check = () => {
				if (predicate(buf)) {
					clearTimeout(timer);
					socket.off("data", onData);
					resolve(buf);
				}
			};
			const onData = (chunk) => {
				buf += chunk.toString("utf8");
				check();
			};
			socket.on("data", onData);
			check();
		});

	try {
		await waitFor((s) => s.includes("LBK Mail IMAP4rev1 ready"));
		assert.ok(buf.includes("SASL-IR"));
		assert.ok(buf.includes("AUTH=PLAIN"));
		assert.ok(buf.includes("AUTH=LOGIN"));

		// Two-step AUTHENTICATE PLAIN (the exact flow Thunderbird hangs on when deadlocked).
		buf = "";
		socket.write("1 AUTHENTICATE PLAIN\r\n");
		await waitFor((s) => s.includes("+ \r\n"));

		buf = "";
		const sasl = Buffer.from("\0user@example.com\0wrong-app-password", "utf8").toString("base64");
		socket.write(`${sasl}\r\n`);
		const reply = await waitFor((s) => s.includes("1 NO "));
		assert.ok(reply.includes("AUTHENTICATIONFAILED"));

		// RFC 3501 §6.2.2 cancel with "*"
		buf = "";
		socket.write("2 AUTHENTICATE PLAIN\r\n");
		await waitFor((s) => s.includes("+ \r\n"));
		buf = "";
		socket.write("*\r\n");
		const cancelled = await waitFor((s) => s.includes("2 BAD "));
		assert.ok(cancelled.includes("cancelled"));

		buf = "";
		socket.write("3 LOGOUT\r\n");
		await waitFor((s) => s.includes("3 OK LOGOUT"));
	} finally {
		socket.destroy();
		await new Promise((resolve) => server.close(resolve));
		if (prevInsecure === undefined) delete process.env.MAIL_ALLOW_INSECURE_AUTH;
		else process.env.MAIL_ALLOW_INSECURE_AUTH = prevInsecure;
	}
});
