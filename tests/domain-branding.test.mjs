import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "domain-branding-test-"));
const mocks = {
	"@/db": "export function getDb() { throw new Error('unused'); }",
	"@/db/schema": "export const appSettings = {}; export const domains = {};",
	"@/lib/domains/public-hosts": `
		export function normalizePublicHostname(value) {
			return value.trim().toLowerCase().replace(/\\.$/, "").replace(/:\\d+$/, "");
		}
		export function webmailHostname(domainHostname, custom) {
			const configured = custom ? normalizePublicHostname(custom) : "";
			return configured || ("mail." + domainHostname.trim().toLowerCase().replace(/\\.$/, ""));
		}
	`,
};

await build({
	stdin: {
		contents: `export { resolveRequestHost, matchDomainByHost, resolveBrandingForDomain, DEFAULT_APP_NAME } from './src/lib/branding/service.ts';`,
		resolveDir: root,
		sourcefile: "domain-branding-test.ts",
	},
	outfile: join(directory, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	packages: "external",
	logLevel: "silent",
	plugins: [{
		name: "domain-branding-mocks",
		setup(builder) {
			builder.onResolve({ filter: /^@\// }, ({ path }) => (path in mocks ? { path, namespace: "mock" } : undefined));
			builder.onLoad({ filter: /.*/, namespace: "mock" }, ({ path }) => ({ contents: mocks[path], loader: "js" }));
		},
	}],
});

const { resolveRequestHost, matchDomainByHost, resolveBrandingForDomain, DEFAULT_APP_NAME } = await import(
	pathToFileURL(join(directory, "entry.mjs")).href
);

after(() => {
	rmSync(directory, { recursive: true, force: true });
});

test("resolveRequestHost normalizes forwarded and direct Host headers", () => {
	assert.equal(resolveRequestHost(new Headers({ "x-forwarded-host": "Mail.Example.COM:443., proxy.local" })), "mail.example.com");
	assert.equal(resolveRequestHost(new Headers({ host: "webmail.acme.vn:8443" })), "webmail.acme.vn");
	assert.equal(resolveRequestHost(new Headers()), null);
});

test("matchDomainByHost prefers custom webmailHostname, then mail.<domain>, then apex", () => {
	const rows = [
		{ id: "d1", hostname: "alpha.com", webmailHostname: "portal.alpha.com" },
		{ id: "d2", hostname: "beta.com", webmailHostname: null },
	];
	assert.equal(matchDomainByHost(rows, "portal.alpha.com")?.id, "d1");
	assert.equal(matchDomainByHost(rows, "mail.alpha.com")?.id, "d1");
	assert.equal(matchDomainByHost(rows, "alpha.com")?.id, "d1");
	assert.equal(matchDomainByHost(rows, "mail.beta.com")?.id, "d2");
	assert.equal(matchDomainByHost(rows, "beta.com")?.id, "d2");
	assert.equal(matchDomainByHost(rows, "unknown.com"), null);
});

test("resolveBrandingForDomain merges domain overrides with global defaults", () => {
	const global = { appName: "Global Mail", iconKey: "branding/app-icon" };

	// Domain overrides both name and icon
	assert.deepEqual(
		resolveBrandingForDomain(global, { brandAppName: "Alpha Mail", brandIconKey: "branding/domains/d1/app-icon" }),
		{ appName: "Alpha Mail", iconKey: "branding/domains/d1/app-icon", hasCustomIcon: true },
	);

	// Domain overrides only name, inherits global icon
	assert.deepEqual(
		resolveBrandingForDomain(global, { brandAppName: "Alpha Mail", brandIconKey: null }),
		{ appName: "Alpha Mail", iconKey: "branding/app-icon", hasCustomIcon: true },
	);

	// Domain overrides only icon, inherits global name
	assert.deepEqual(
		resolveBrandingForDomain(global, { brandAppName: null, brandIconKey: "branding/domains/d1/app-icon" }),
		{ appName: "Global Mail", iconKey: "branding/domains/d1/app-icon", hasCustomIcon: true },
	);

	// No domain match falls back to global, or DEFAULT_APP_NAME when global is empty
	assert.deepEqual(resolveBrandingForDomain(global, null), {
		appName: "Global Mail",
		iconKey: "branding/app-icon",
		hasCustomIcon: true,
	});
	assert.deepEqual(resolveBrandingForDomain(null, null), {
		appName: DEFAULT_APP_NAME,
		iconKey: null,
		hasCustomIcon: false,
	});
});
