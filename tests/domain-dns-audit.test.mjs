import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "node_modules", "lbkmail-domain-dns-audit-"));
after(() => rmSync(outDir, { recursive: true, force: true }));
await build({
	entryPoints: {
		audit: join(root, "src/lib/domains/dns-audit.ts"),
		query: join(root, "src/lib/dns-query.ts"),
	},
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
const { queryDns } = await import(pathToFileURL(join(outDir, "query.mjs")).href);

const TYPES = { A: 1, AAAA: 28, CNAME: 5, MX: 15, PTR: 12, TXT: 16 };
const originalFetch = globalThis.fetch;
after(() => { globalThis.fetch = originalFetch; });

function mockDns(zone, { rawTxt = false } = {}) {
	globalThis.fetch = async (input) => {
		const url = new URL(String(input));
		const name = url.searchParams.get("name").toLowerCase();
		const type = url.searchParams.get("type");
		const records = zone[`${name}|${type}`] ?? [];
		const answer = records.map((data) => ({
			name,
			type: TYPES[type],
			TTL: 300,
			data: type === "TXT" ? (rawTxt ? data : `"${data}"`) : data,
		}));
		return Response.json({ Status: 0, Answer: answer });
	};
}

const EXPECTED_KEY = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAtestExpectedKey1234567890";
const WRONG_KEY = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAdifferentWrongKey0987654321";

const manualView = (overrides = {}) => ({
	routing: {
		status: "manual",
		records: [],
		missing: [
			{ type: "A", name: "mail.example.com", content: "45.77.172.128" },
			{ type: "MX", name: "example.com", content: "10 mail.example.com" },
			{ type: "TXT", name: "example.com", content: "v=spf1 a:mail.example.com ~all" },
			{ type: "TXT", name: "mail._domainkey.example.com", content: `v=DKIM1; k=rsa; p=${EXPECTED_KEY}` },
			{ type: "TXT", name: "_dmarc.example.com", content: "v=DMARC1; p=none" },
		],
	},
	sending: [],
	sendingEnabled: true,
	dkimSelector: "mail",
	...overrides,
});

const baseZone = (extra = {}) => ({
	"example.com|MX": ["10 mail.example.com."],
	"mail.example.com|A": ["45.77.172.128"],
	"example.com|TXT": ["v=spf1 a:mail.example.com ~all"],
	"mail._domainkey.example.com|TXT": [`v=DKIM1; k=rsa; p=${EXPECTED_KEY}`],
	"_dmarc.example.com|TXT": ["v=DMARC1; p=none"],
	...extra,
});

test("DKIM rejects wrong public key when expected key is configured", async () => {
	mockDns(baseZone({
		"mail._domainkey.example.com|TXT": [`v=DKIM1; k=rsa; p=${WRONG_KEY}`],
	}));
	const audit = await auditDomainDns("example.com", manualView(), "smtp", {
		senderAddresses: ["45.77.172.128"],
		receivingProvider: "smtp",
	});
	assert.equal(audit.dkim.status, "missing");
	assert.deepEqual(audit.dkim.found, []);
});

test("DKIM accepts matching public key even with whitespace inside p= or multi-chunk TXT", async () => {
	const chunk1 = `v=DKIM1; k=rsa; p=${EXPECTED_KEY.slice(0, 20)}`;
	const chunk2 = EXPECTED_KEY.slice(20);
	mockDns(baseZone({
		"mail._domainkey.example.com|TXT": [`"${chunk1}" "${chunk2}"`],
	}), { rawTxt: true });
	const audit = await auditDomainDns("example.com", manualView(), "smtp", {
		senderAddresses: ["45.77.172.128"],
		receivingProvider: "smtp",
	});
	assert.equal(audit.dkim.status, "ok");
});

test("DKIM rejects revoked key (empty p=), non-DKIM TXT, and mismatched k= algorithm", async () => {
	for (const txt of [
		"v=DKIM1; k=rsa; p=",
		"google-site-verification=abc123",
		`v=DKIM1; k=ed25519; p=${EXPECTED_KEY}`,
	]) {
		mockDns(baseZone({ "mail._domainkey.example.com|TXT": [txt] }));
		const audit = await auditDomainDns("example.com", manualView(), "smtp");
		assert.equal(audit.dkim.status, "missing", `expected missing for ${txt}`);
	}
});

test("DKIM without expected key validates DKIM syntax and rejects revoked or garbage TXT", async () => {
	const viewNoExpectedDkim = manualView({
		routing: {
			status: "manual",
			records: [],
			missing: [
				{ type: "MX", name: "example.com", content: "10 mail.example.com" },
				{ type: "TXT", name: "example.com", content: "v=spf1 a:mail.example.com ~all" },
			],
		},
	});
	mockDns(baseZone({ "mail._domainkey.example.com|TXT": [`v=DKIM1; k=rsa; p=${WRONG_KEY}`] }));
	assert.equal((await auditDomainDns("example.com", viewNoExpectedDkim, "smtp")).dkim.status, "ok");

	mockDns(baseZone({ "mail._domainkey.example.com|TXT": ["v=DKIM1; k=rsa; p="] }));
	assert.equal((await auditDomainDns("example.com", viewNoExpectedDkim, "smtp")).dkim.status, "missing");

	mockDns(baseZone({ "mail._domainkey.example.com|TXT": ["not-a-dkim-record"] }));
	assert.equal((await auditDomainDns("example.com", viewNoExpectedDkim, "smtp")).dkim.status, "missing");
});

test("MX rejects third-party MX and stale mail host IP on manual domain", async () => {
	mockDns(baseZone({ "example.com|MX": ["10 mx.other-provider.com."] }));
	let audit = await auditDomainDns("example.com", manualView(), "smtp", {
		senderAddresses: ["45.77.172.128"],
		receivingProvider: "smtp",
	});
	assert.equal(audit.mx.status, "missing");

	mockDns(baseZone({ "mail.example.com|A": ["103.221.221.78"] }));
	audit = await auditDomainDns("example.com", manualView(), "smtp", {
		senderAddresses: ["45.77.172.128"],
		receivingProvider: "smtp",
	});
	assert.equal(audit.mx.status, "missing");

	mockDns(baseZone({ "mail.example.com|A": [] }));
	audit = await auditDomainDns("example.com", manualView(), "smtp", {
		senderAddresses: ["45.77.172.128"],
		receivingProvider: "smtp",
	});
	assert.equal(audit.mx.status, "missing");

	mockDns(baseZone());
	audit = await auditDomainDns("example.com", manualView(), "smtp", {
		senderAddresses: ["45.77.172.128"],
		receivingProvider: "smtp",
	});
	assert.equal(audit.mx.status, "ok");
});

test("MX validates Resend and SES inbound targets when receivingProvider is set", async () => {
	const providerView = { routing: { status: "ready", records: [], missing: [] }, sending: [] };
	mockDns(baseZone({ "example.com|MX": ["10 inbound-smtp.us-east-1.amazonaws.com."] }));
	assert.equal((await auditDomainDns("example.com", providerView, "resend", { receivingProvider: "resend" })).mx.status, "ok");
	assert.equal((await auditDomainDns("example.com", providerView, "ses", { receivingProvider: "ses" })).mx.status, "ok");

	mockDns(baseZone({ "example.com|MX": ["10 mx.unrelated.example."] }));
	assert.equal((await auditDomainDns("example.com", providerView, "resend", { receivingProvider: "resend" })).mx.status, "missing");
	assert.equal((await auditDomainDns("example.com", providerView, "ses", { receivingProvider: "ses" })).mx.status, "missing");
});

test("DMARC validates prefix, policy tag, and rejects multiple DMARC records", async () => {
	for (const okRecord of [
		"v=DMARC1; p=none;",
		"v=DMARC1; p=quarantine; rua=mailto:dmarc@example.com",
		"v=DMARC1; p=reject",
	]) {
		mockDns(baseZone({ "_dmarc.example.com|TXT": [okRecord] }));
		assert.equal((await auditDomainDns("example.com", manualView(), "smtp")).dmarc.status, "ok");
	}

	for (const badRecords of [
		["v=DMARC1; rua=mailto:dmarc@example.com"],
		["v=DMARC1; p=invalid"],
		["foo v=DMARC1; p=none"],
		["v=DMARC10; p=none"],
		["v=DMARC1; p=none", "v=DMARC1; p=reject"],
	]) {
		mockDns(baseZone({ "_dmarc.example.com|TXT": badRecords }));
		assert.equal((await auditDomainDns("example.com", manualView(), "smtp")).dmarc.status, "missing");
	}
});

test("SPF rejects multiple records even on non-manual domains, handles 10 MX hosts, permerror on >10 lookups, and dual-CIDR IPv6", async () => {
	const nonManualView = { routing: { status: "ready", records: [], missing: [] }, sending: [] };
	mockDns(baseZone({
		"example.com|TXT": ["v=spf1 include:a.example ~all", "v=spf1 -all"],
	}));
	assert.equal((await auditDomainDns("example.com", nonManualView, "none")).spf.status, "missing");

	const tenMx = Array.from({ length: 10 }, (_, i) => `${i + 1} mx${i}.example.com.`);
	const mxIps = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`mx${i}.example.com|A`, [i === 9 ? "45.77.172.128" : "203.0.113.1"]]));
	mockDns(baseZone({
		"example.com|MX": tenMx,
		"example.com|TXT": ["v=spf1 mx ~all"],
		...mxIps,
	}));
	assert.equal((await auditDomainDns("example.com", manualView(), "smtp", { senderAddresses: ["45.77.172.128"] })).spf.status, "ok");

	const elevenIncludes = Array.from({ length: 11 }, (_, i) => `include:inc${i}.example`).join(" ");
	const incZone = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`inc${i}.example|TXT`, ["v=spf1 ip4:203.0.113.1 ~all"]]));
	mockDns(baseZone({
		"example.com|TXT": [`v=spf1 ${elevenIncludes} ~all`],
		...incZone,
	}));
	assert.equal((await auditDomainDns("example.com", manualView(), "smtp", { senderAddresses: ["45.77.172.128"] })).spf.status, "missing");

	mockDns(baseZone({
		"example.com|TXT": ["v=spf1 a:mail.example.com/24//64 ~all"],
		"mail.example.com|AAAA": ["2001:db8:1:2::10"],
	}));
	assert.equal((await auditDomainDns("example.com", manualView(), "smtp", { senderAddresses: ["2001:db8:1:2::99"] })).spf.status, "ok");
});

test("queryDns decodes multi-chunk TXT and escaped quotes", async () => {
	mockDns({
		'test.example.com|TXT': ['"v=DKIM1; " "k=rsa; \\"note\\"=ok"'],
	}, { rawTxt: true });
	const results = await queryDns("test.example.com", "TXT");
	assert.deepEqual(results, ['v=DKIM1; k=rsa; "note"=ok']);
});
