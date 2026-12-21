import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "node_modules", "lbkmail-domain-dns-spf-"));
after(() => rmSync(outDir, { recursive: true, force: true }));
await build({
	entryPoints: { audit: join(root, "src/lib/domains/dns-audit.ts"), manual: join(root, "src/lib/domains/manual-dns.ts") },
	outdir: outDir,
	outExtension: { ".js": ".mjs" },
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	alias: { "@": join(root, "src") },
	logLevel: "silent",
});
const { auditDomainDns } = await import(pathToFileURL(join(outDir, "audit.mjs")).href);
const { getManualDomainDns } = await import(pathToFileURL(join(outDir, "manual.mjs")).href);

const TYPES = { A: 1, AAAA: 28, CNAME: 5, MX: 15, PTR: 12, TXT: 16 };
const originalFetch = globalThis.fetch;
after(() => { globalThis.fetch = originalFetch; });

function mockDns(zone) {
	globalThis.fetch = async (input) => {
		const url = new URL(String(input));
		const name = url.searchParams.get("name").toLowerCase();
		const type = url.searchParams.get("type");
		const records = zone[`${name}|${type}`] ?? [];
		const answer = records.map((data) => ({
			name,
			type: TYPES[type],
			TTL: 300,
			data: type === "TXT" ? `"${data}"` : data,
		}));
		return Response.json({ Status: 0, Answer: answer });
	};
}

const view = (overrides = {}) => ({
	routing: {
		status: "manual",
		records: [],
		missing: [
			{ type: "MX", name: "example.com", content: "10 mail.example.com" },
			{ type: "TXT", name: "example.com", content: "v=spf1 a:mail.example.com ~all" },
		],
	},
	sending: [],
	sendingEnabled: true,
	dkimSelector: "mail",
	...overrides,
});

const baseZone = (spf, extra = {}) => ({
	"example.com|MX": ["10 mail.example.com."],
	"example.com|A": ["103.221.221.75"],
	"mail.example.com|A": ["45.77.172.128"],
	"_dmarc.example.com|TXT": ["v=DMARC1; p=none"],
	"example.com|TXT": [spf],
	...extra,
});

test("SPF record authorizing another provider's IP does not pass a self-hosted domain", async () => {
	mockDns(baseZone(
		"v=spf1 +a +mx +ip4:103.221.221.75 +include:azdigi-mailgateway.com +ip4:103.221.221.78 ~all",
		{
			"example.com|MX": ["10 mx.azdigi-mailgateway.com."],
			"mx.azdigi-mailgateway.com|A": ["103.221.221.75"],
			"azdigi-mailgateway.com|TXT": ["v=spf1 ip4:103.221.221.0/24 ~all"],
		},
	));
	const audit = await auditDomainDns("example.com", view(), "smtp");
	assert.equal(audit.spf.status, "missing");
	assert.deepEqual(audit.spf.found, []);
});

test("SPF passes when it authorizes the mail host's address via a:", async () => {
	mockDns(baseZone("v=spf1 a:mail.example.com ~all"));
	const audit = await auditDomainDns("example.com", view(), "smtp");
	assert.equal(audit.spf.status, "ok");
});

test("SPF passes when it explicitly lists the mail host's address", async () => {
	mockDns(baseZone("v=spf1 ip4:103.221.221.75 ip4:45.77.172.128/32 ~all"));
	const audit = await auditDomainDns("example.com", view(), "smtp");
	assert.equal(audit.spf.status, "ok");
});

test("SPF passes through an include that authorizes the mail host, and fails when it does not", async () => {
	mockDns(baseZone("v=spf1 include:relay.example ~all", { "relay.example|TXT": ["v=spf1 ip4:45.77.172.128 ~all"] }));
	assert.equal((await auditDomainDns("example.com", view(), "smtp")).spf.status, "ok");

	mockDns(baseZone("v=spf1 include:relay.example ~all", { "relay.example|TXT": ["v=spf1 ip4:198.51.100.0/24 ~all"] }));
	assert.equal((await auditDomainDns("example.com", view(), "smtp")).spf.status, "missing");
});

test("SPF mx mechanism follows the published MX hosts", async () => {
	mockDns(baseZone("v=spf1 mx ~all"));
	assert.equal((await auditDomainDns("example.com", view(), "smtp")).spf.status, "ok");

	mockDns(baseZone("v=spf1 mx ~all", {
		"example.com|MX": ["10 mx.other.example."],
		"mx.other.example|A": ["203.0.113.9"],
	}));
	assert.equal((await auditDomainDns("example.com", view(), "smtp")).spf.status, "missing");
});

test("multiple SPF records, or no A record for the mail host, do not pass", async () => {
	mockDns(baseZone("v=spf1 ip4:45.77.172.128 ~all", { "example.com|TXT": ["v=spf1 ip4:45.77.172.128 ~all", "v=spf1 -all"] }));
	assert.equal((await auditDomainDns("example.com", view(), "smtp")).spf.status, "missing");

	mockDns(baseZone("v=spf1 ip4:45.77.172.128 ~all", { "mail.example.com|A": [] }));
	assert.equal((await auditDomainDns("example.com", view(), "smtp")).spf.status, "missing");
});

test("provider-managed domains still accept their provider's SPF record", async () => {
	mockDns({
		"example.com|MX": ["10 route1.mx.cloudflare.net."],
		"_dmarc.example.com|TXT": ["v=DMARC1; p=none"],
		"send.example.com|TXT": ["v=spf1 include:amazonses.com ~all"],
	});
	const audit = await auditDomainDns("example.com", {
		routing: { status: "ready", records: [], missing: [] },
		sending: [],
	},
	"resend");
	assert.equal(audit.spf.status, "ok");
});

test("SPF is checked against the install's own address, not a stale mail-host IP", async () => {
	// Like a domain whose mail.libay.org still points at the old provider: the
	// record authorizes that stale address but not this server's IP.
	mockDns(baseZone(
		"v=spf1 +a +mx +ip4:103.221.221.78 ~all",
		{ "mail.example.com|A": ["103.221.221.78"] },
	));
	const audit = await auditDomainDns("example.com", view(), "smtp", { senderAddresses: ["45.77.172.128"] });
	assert.equal(audit.spf.status, "missing");
});

test("manual DNS instructions include the mail host A record at the install's address", async () => {
	const dns = await getManualDomainDns({ APP_URL: "http://45.77.172.128:3000", LBKMAIL_RUNTIME: "node" }, "libay.org");
	const records = dns.routing.missing;
	assert.deepEqual(records.find((record) => record.type === "A"), { type: "A", name: "mail.libay.org", content: "45.77.172.128", ttl: 3600 });
	assert.ok(records.some((record) => record.type === "MX" && record.content === "10 mail.libay.org"));
	assert.ok(records.some((record) => record.type === "TXT" && record.content === "v=spf1 a:mail.libay.org ~all"));
});

test("manual DNS instructions use the domain's webmail hostname for the A record while keeping Postfix mail host for MX/SPF", async () => {
	const previous = process.env.MAIL_HOSTNAME;
	process.env.MAIL_HOSTNAME = "mail.libay.org";
	try {
		const defaultWebmail = await getManualDomainDns(
			{ APP_URL: "http://207.148.78.210:3000", LBKMAIL_RUNTIME: "node" },
			"mocwp.com",
		);
		assert.deepEqual(defaultWebmail.routing.missing.find((record) => record.type === "A"), {
			type: "A",
			name: "mail.mocwp.com",
			content: "207.148.78.210",
			ttl: 3600,
		});
		assert.ok(defaultWebmail.routing.missing.some((record) => record.type === "MX" && record.content === "10 mail.libay.org"));
		assert.ok(defaultWebmail.routing.missing.some((record) => record.type === "TXT" && record.content === "v=spf1 a:mail.libay.org ~all"));

		const customWebmail = await getManualDomainDns(
			{ APP_URL: "http://207.148.78.210:3000", LBKMAIL_RUNTIME: "node" },
			"mocwp.com",
			"webmail.mocwp.com",
		);
		assert.deepEqual(customWebmail.routing.missing.find((record) => record.type === "A"), {
			type: "A",
			name: "webmail.mocwp.com",
			content: "207.148.78.210",
			ttl: 3600,
		});
		assert.ok(customWebmail.routing.missing.some((record) => record.type === "MX" && record.content === "10 mail.libay.org"));
		assert.ok(customWebmail.routing.missing.some((record) => record.type === "TXT" && record.content === "v=spf1 a:mail.libay.org ~all"));
	} finally {
		if (previous === undefined) delete process.env.MAIL_HOSTNAME;
		else process.env.MAIL_HOSTNAME = previous;
	}
});
