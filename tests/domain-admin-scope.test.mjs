import assert from "node:assert/strict";
import test from "node:test";
import { loadApp } from "./helpers/real-db.mjs";

const { app, newDatabase } = await loadApp("domain-admin-scope", `
	export { GET as listAccounts, POST as createAccount } from "./src/app/api/accounts/route.ts";
	export { GET as getAccount, PATCH as patchAccount } from "./src/app/api/accounts/[id]/route.ts";
	export { GET as listDomains, POST as createDomain } from "./src/app/api/domains/route.ts";
	export { PATCH as patchDomain } from "./src/app/api/domains/[id]/route.ts";
	export { POST as checkDomain } from "./src/app/api/domains/check/route.ts";
	export { createSession } from "./src/lib/auth/session.ts";
`);

const seed = `
	INSERT INTO users (id, email, password_hash, name, role, is_primary_admin, created_at) VALUES
		('owner', 'owner@libay.org', 'hash', 'Owner', 'admin', 1, 1),
		('domadmin', 'admin@other.org', 'hash', 'Other Admin', 'admin', 0, 1),
		('u1', 'user@libay.org', 'hash', 'Libay User', 'user', 0, 1),
		('u2', 'user@other.org', 'hash', 'Other User', 'user', 0, 1);
	INSERT INTO domains (id, user_id, hostname, zone_id, status, created_at) VALUES
		('d1', 'owner', 'libay.org', 'manual', 'active', 1),
		('d2', 'owner', 'other.org', 'manual', 'active', 1);
`;

async function setup(t) {
	const fixture = await newDatabase(t, seed);
	fixture.env.LBKMAIL_RUNTIME = "node";
	globalThis.__lbkmailNodeEnv = fixture.env;
	t.after(() => { delete globalThis.__lbkmailNodeEnv; });
	const ownerToken = await app.createSession(fixture.env, "owner");
	const otherToken = await app.createSession(fixture.env, "domadmin");
	const request = (token, path, method = "GET", body) => new Request(`http://localhost${path}`, {
		method,
		headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
		...(body ? { body: JSON.stringify(body) } : {}),
	});
	return { ...fixture, ownerToken, otherToken, request };
}

test("the primary admin assigns a domain to an admin, unlocking user management without domain management by default", async (t) => {
	const { request, ownerToken, sqlite } = await setup(t);
	const response = await app.patchAccount(request(ownerToken, "/api/accounts/domadmin", "PATCH", {
		name: "Other Admin", role: "admin", disabled: false, canManageMailboxes: false, managedDomains: ["d2"],
	}), { params: Promise.resolve({ id: "domadmin" }) });
	assert.equal(response.status, 200);
	assert.equal(sqlite.prepare("SELECT admin_user_id FROM domains WHERE id = 'd2'").get().admin_user_id, "domadmin");
	assert.equal(sqlite.prepare("SELECT admin_user_id FROM domains WHERE id = 'd1'").get().admin_user_id, null);
	const flags = sqlite.prepare("SELECT can_manage_domains, can_manage_users FROM users WHERE id = 'domadmin'").get();
	assert.equal(flags.can_manage_domains, 0);
	assert.equal(flags.can_manage_users, 1);
	const detail = await (await app.getAccount(request(ownerToken, "/api/accounts/domadmin"), { params: Promise.resolve({ id: "domadmin" }) })).json();
	assert.deepEqual(detail.account.managedDomains, ["d2"]);
	assert.equal(detail.account.canManageDomains, false);

	// Explicitly enabling and then disabling canManageDomains on a domain admin is respected.
	const grant = await app.patchAccount(request(ownerToken, "/api/accounts/domadmin", "PATCH", {
		name: "Other Admin", role: "admin", disabled: false, canManageMailboxes: false, canManageDomains: true, managedDomains: ["d2"],
	}), { params: Promise.resolve({ id: "domadmin" }) });
	assert.equal(grant.status, 200);
	assert.equal(sqlite.prepare("SELECT can_manage_domains FROM users WHERE id = 'domadmin'").get().can_manage_domains, 1);

	const revoke = await app.patchAccount(request(ownerToken, "/api/accounts/domadmin", "PATCH", {
		name: "Other Admin", role: "admin", disabled: false, canManageMailboxes: false, canManageDomains: false, managedDomains: ["d2"],
	}), { params: Promise.resolve({ id: "domadmin" }) });
	assert.equal(revoke.status, 200);
	assert.equal(sqlite.prepare("SELECT can_manage_domains FROM users WHERE id = 'domadmin'").get().can_manage_domains, 0);
});

test("creating a new admin account assigns the free domain and grants user management without domain management", async (t) => {
	const { request, ownerToken, sqlite } = await setup(t);
	sqlite.prepare("INSERT INTO domains (id, user_id, hostname, zone_id, status, created_at) VALUES ('d3', 'owner', 'third.org', 'manual', 'active', 1)").run();
	const created = await app.createAccount(request(ownerToken, "/api/accounts", "POST", {
		username: "mgr", domainId: "d3", password: "password123", role: "admin", useAllDomains: false, aliases: [],
	}));
	assert.equal(created.status, 201);
	const body = await created.json();
	assert.equal(sqlite.prepare("SELECT admin_user_id FROM domains WHERE id = 'd3'").get().admin_user_id, body.account.id);
	const flags = sqlite.prepare("SELECT can_manage_domains, can_manage_users FROM users WHERE id = ?").get(body.account.id);
	assert.equal(flags.can_manage_domains, 0);
	assert.equal(flags.can_manage_users, 1);
});

test("a domain admin only lists, creates and edits email accounts on the assigned domain", async (t) => {
	const { request, ownerToken, otherToken, sqlite } = await setup(t);
	await app.patchAccount(request(ownerToken, "/api/accounts/domadmin", "PATCH", {
		name: "Other Admin", role: "admin", disabled: false, canManageMailboxes: false, managedDomains: ["d2"],
	}), { params: Promise.resolve({ id: "domadmin" }) });

	const listed = await (await app.listAccounts(request(otherToken, "/api/accounts"))).json();
	assert.deepEqual(listed.accounts.map((account) => account.email).sort(), ["admin@other.org", "user@other.org"]);

	const created = await app.createAccount(request(otherToken, "/api/accounts", "POST", {
		username: "sales", domainId: "d2", password: "password123", role: "user", useAllDomains: false, aliases: [],
	}));
	assert.equal(created.status, 201);
	const foreign = await app.createAccount(request(otherToken, "/api/accounts", "POST", {
		username: "foreign", domainId: "d1", password: "password123", role: "user", useAllDomains: false, aliases: [],
	}));
	assert.equal(foreign.status, 404);
	const adminRole = await app.createAccount(request(otherToken, "/api/accounts", "POST", {
		username: "boss", domainId: "d2", password: "password123", role: "admin", useAllDomains: false, aliases: [],
	}));
	assert.equal(adminRole.status, 403);

	const edited = await app.patchAccount(request(otherToken, "/api/accounts/u2", "PATCH", {
		name: "Renamed", role: "user", disabled: false, canManageMailboxes: false, storageLimitGb: 1.5,
	}), { params: Promise.resolve({ id: "u2" }) });
	assert.equal(edited.status, 200);
	assert.equal(sqlite.prepare("SELECT name FROM users WHERE id = 'u2'").get().name, "Renamed");
	assert.ok(sqlite.prepare("SELECT storage_limit_bytes FROM users WHERE id = 'u2'").get().storage_limit_bytes > 0);
	const outside = await app.patchAccount(request(otherToken, "/api/accounts/u1", "PATCH", {
		name: "Hacked", role: "user", disabled: false, canManageMailboxes: false,
	}), { params: Promise.resolve({ id: "u1" }) });
	assert.equal(outside.status, 404);
	const outsideDetail = await app.getAccount(request(otherToken, "/api/accounts/u1"), { params: Promise.resolve({ id: "u1" }) });
	assert.equal(outsideDetail.status, 404);
});

test("the primary admin still sees and manages every domain and account", async (t) => {
	const { request, ownerToken } = await setup(t);
	await app.patchAccount(request(ownerToken, "/api/accounts/domadmin", "PATCH", {
		name: "Other Admin", role: "admin", disabled: false, canManageMailboxes: false, managedDomains: ["d2"],
	}), { params: Promise.resolve({ id: "domadmin" }) });
	const listed = await (await app.listAccounts(request(ownerToken, "/api/accounts"))).json();
	assert.deepEqual(listed.accounts.map((account) => account.email).sort(), ["admin@other.org", "owner@libay.org", "user@libay.org", "user@other.org"]);
	const edited = await app.patchAccount(request(ownerToken, "/api/accounts/u1", "PATCH", {
		name: "Owner Edit", role: "user", disabled: false, canManageMailboxes: false,
	}), { params: Promise.resolve({ id: "u1" }) });
	assert.equal(edited.status, 200);
});

test("a domain admin cannot add or preflight-check new domains", async (t) => {
	const { request, ownerToken, otherToken } = await setup(t);
	await app.patchAccount(request(ownerToken, "/api/accounts/domadmin", "PATCH", {
		name: "Other Admin", role: "admin", disabled: false, canManageMailboxes: false, managedDomains: ["d2"],
	}), { params: Promise.resolve({ id: "domadmin" }) });

	const withNextUrl = (req) => Object.assign(req, { nextUrl: new URL(req.url) });
	const ownerList = await (await app.listDomains(withNextUrl(request(ownerToken, "/api/domains")))).json();
	assert.equal(ownerList.canCreateDomain, true);

	const domainAdminList = await (await app.listDomains(withNextUrl(request(otherToken, "/api/domains")))).json();
	assert.equal(domainAdminList.canCreateDomain, false);

	const checkRes = await app.checkDomain(request(otherToken, "/api/domains/check", "POST", { hostname: "new-domain.org" }));
	assert.equal(checkRes.status, 403);

	const createRes = await app.createDomain(request(otherToken, "/api/domains", "POST", {
		hostname: "new-domain.org", enableRouting: true, skipDns: true,
	}));
	assert.equal(createRes.status, 403);

	const patchRes = await app.patchDomain(request(otherToken, "/api/domains/d2", "PATCH", {
		dnsSkipped: false,
	}), { params: Promise.resolve({ id: "d2" }) });
	assert.equal(patchRes.status, 403);
});

test("the primary admin always has full permissions and is not scoped via managedDomains", async (t) => {
	const { request, ownerToken, sqlite } = await setup(t);
	const before = await (await app.getAccount(request(ownerToken, "/api/accounts/owner"), { params: Promise.resolve({ id: "owner" }) })).json();
	assert.equal(before.account.canManageMailboxes, true);
	assert.equal(before.account.canManageDomains, true);
	assert.equal(before.account.canManageUsers, true);

	const patched = await app.patchAccount(request(ownerToken, "/api/accounts/owner", "PATCH", {
		name: "Owner", role: "admin", disabled: false, canManageMailboxes: false, canManageDomains: false, canManageUsers: false, managedDomains: ["d1"],
	}), { params: Promise.resolve({ id: "owner" }) });
	assert.equal(patched.status, 200);
	const flags = sqlite.prepare("SELECT can_manage_mailboxes, can_manage_domains, can_manage_users FROM users WHERE id = 'owner'").get();
	assert.equal(flags.can_manage_mailboxes, 1);
	assert.equal(flags.can_manage_domains, 1);
	assert.equal(flags.can_manage_users, 1);
	assert.equal(sqlite.prepare("SELECT admin_user_id FROM domains WHERE id = 'd1'").get().admin_user_id, null);
});
