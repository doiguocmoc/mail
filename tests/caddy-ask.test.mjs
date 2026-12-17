import assert from "node:assert/strict";
import test from "node:test";
import { loadApp } from "./helpers/real-db.mjs";

const { app, newDatabase } = await loadApp("caddy-ask", `
	export { GET } from "./src/app/api/internal/caddy/ask/route.ts";
`);

test("Caddy's on-demand TLS ask endpoint allows domains only after SSL is explicitly enabled", async (t) => {
	const fixture = await newDatabase(t, `
		INSERT INTO users (id, email, password_hash, name, role, is_primary_admin, created_at) VALUES ('u', 'a@libay.org', 'hash', 'A', 'admin', 1, 1);
		INSERT INTO domains (id, user_id, hostname, zone_id, status, webmail_hostname, webmail_ssl_enabled, created_at) VALUES ('d1', 'u', 'libay.org', 'manual', 'active', 'webmail.libay.org', 1, 1);
		INSERT INTO domains (id, user_id, hostname, zone_id, status, webmail_hostname, created_at) VALUES ('d2', 'u', 'pending-ssl.org', 'manual', 'active', 'webmail.pending-ssl.org', 1);
		INSERT INTO domain_tracking_hosts (domain_id, hostname, created_at) VALUES ('d1', 'pixel.example.net', 1);
	`);
	fixture.env.LBKMAIL_RUNTIME = "node";
	fixture.env.APP_URL = "https://mail.libay.org";
	globalThis.__lbkmailNodeEnv = fixture.env;
	t.after(() => { delete globalThis.__lbkmailNodeEnv; });
	const ask = (domain) => app.GET(new Request(`http://127.0.0.1:3000/api/internal/caddy/ask?domain=${encodeURIComponent(domain)}`));
	for (const domain of ["mail.libay.org", "webmail.libay.org", "libay.org", "pixel.example.net", "MAIL.LIBAY.ORG."]) {
		assert.equal((await ask(domain)).status, 200, domain);
	}
	for (const domain of ["mail.pending-ssl.org", "webmail.pending-ssl.org", "pending-ssl.org", "evil.example", "mail.other.org", ""]) {
		assert.equal((await ask(domain)).status === 200, false, domain);
	}
});
