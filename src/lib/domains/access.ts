import { and, eq, inArray, ne, or } from "drizzle-orm";
import { getDb } from "@/db";
import { domains } from "@/db/schema";
import { canManageDomains, isPrimaryAdmin } from "@/lib/auth/admin";
import { EXTERNAL_ZONE_ID } from "@/lib/domains/external";

export type DomainActor = {
	id: string;
	role: string;
	isPrimaryAdmin?: boolean;
	canManageDomains?: boolean;
	canManageMailboxes?: boolean;
	createdByUserId?: string | null;
};

export type AccountDomainScope = { all: boolean; hostnames: Set<string> };

/** A domain-scoped admin (assigned a domain) only reaches their own/assigned domains; otherwise keep legacy creator delegation. */
export function domainOwnerIdsForAccess(actor: DomainActor, scoped = false): string[] {
	return !scoped && actor.canManageMailboxes && actor.createdByUserId && actor.createdByUserId !== actor.id
		? [actor.id, actor.createdByUserId]
		: [actor.id];
}

async function actorIsDomainScoped(db: ReturnType<typeof getDb>, actor: DomainActor): Promise<boolean> {
	if (isPrimaryAdmin(actor as Parameters<typeof isPrimaryAdmin>[0])) return false;
	const [assigned] = await db.select({ id: domains.id }).from(domains).where(eq(domains.adminUserId, actor.id)).limit(1);
	return !!assigned;
}

/** Domain-scoped admins manage only their assigned domains and cannot add new domains. */
export async function canCreateDomains(env: CloudflareEnv, actor: DomainActor): Promise<boolean> {
	if (!canManageDomains({
		role: actor.role as "admin" | "user",
		isPrimaryAdmin: !!actor.isPrimaryAdmin,
		canManageDomains: !!actor.canManageDomains,
	})) {
		return false;
	}
	return !(await actorIsDomainScoped(getDb(env), actor));
}

/** Domains an actor may see in Admin -> Domains: primary sees all, an admin sees owned and assigned domains. */
export async function listDomainsForActor(env: CloudflareEnv, actor: DomainActor) {
	const db = getDb(env);
	const ownerIds = domainOwnerIdsForAccess(actor, await actorIsDomainScoped(db, actor));
	return db
		.select()
		.from(domains)
		.where(and(or(inArray(domains.userId, ownerIds), eq(domains.adminUserId, actor.id)), ne(domains.zoneId, EXTERNAL_ZONE_ID)));
}

export async function domainVisibleToActor(env: CloudflareEnv, actor: DomainActor, domainId: string) {
	const db = getDb(env);
	const [domain] = await db.select().from(domains).where(eq(domains.id, domainId)).limit(1);
	if (!domain) return null;
	if (domain.adminUserId === actor.id) return domain;
	return domainOwnerIdsForAccess(actor, await actorIsDomainScoped(db, actor)).includes(domain.userId) ? domain : null;
}

/** The email domains of a non-primary admin's own/assigned domains, used to scope account management. */
export async function accountDomainScope(env: CloudflareEnv, actor: DomainActor): Promise<AccountDomainScope> {
	if (isPrimaryAdmin(actor as Parameters<typeof isPrimaryAdmin>[0])) return { all: true, hostnames: new Set() };
	const db = getDb(env);
	try {
		const rows = await db
			.select({ hostname: domains.hostname })
			.from(domains)
			.where(or(eq(domains.userId, actor.id), eq(domains.adminUserId, actor.id)));
		return { all: false, hostnames: new Set(rows.map((row) => row.hostname.toLowerCase())) };
	} catch {
		return { all: false, hostnames: new Set() };
	}
}

export function emailDomainOf(email: string): string {
	const at = email.lastIndexOf("@");
	return at < 0 ? "" : email.slice(at + 1).trim().toLowerCase();
}

export function emailInAccountScope(scope: AccountDomainScope, email: string): boolean {
	return scope.all || scope.hostnames.has(emailDomainOf(email));
}

/** Admin scope check for a target account: primary manages all; domain admins only plain users on their domains. */
export async function accountInAdminScope(
	env: CloudflareEnv,
	actor: DomainActor,
	account: { id: string; email: string; role: string },
): Promise<boolean> {
	if (isPrimaryAdmin(actor as Parameters<typeof isPrimaryAdmin>[0])) return true;
	if (account.id === actor.id) return true;
	if (account.role !== "user") return false;
	return emailInAccountScope(await accountDomainScope(env, actor), account.email);
}
