import { eq, ne } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { domains } from "@/db/schema";
import { isAdmin, isPrimaryAdmin } from "@/lib/auth/admin";
import { requireUser } from "@/lib/auth/cookies";
import { UnauthorizedError } from "@/lib/auth/unauthorized";
import { domainVisibleToActor, listDomainsForActor } from "@/lib/domains/access";
import { EXTERNAL_ZONE_ID } from "@/lib/domains/external";
import { getEnv } from "@/lib/env";

export async function listAccessibleDomainsForBackup(
	env: AppEnv,
	user: Parameters<typeof isPrimaryAdmin>[0] & Parameters<typeof listDomainsForActor>[1],
): Promise<{ id: string; hostname: string }[]> {
	if (isPrimaryAdmin(user)) {
		return getDb(env)
			.select({ id: domains.id, hostname: domains.hostname })
			.from(domains)
			.where(ne(domains.zoneId, EXTERNAL_ZONE_ID));
	}
	const list = await listDomainsForActor(env, user);
	return list.map((domain) => ({ id: domain.id, hostname: domain.hostname }));
}

/**
 * Authorization gate for per-domain Google Drive backup routes.
 * Primary admin can manage any domain; a domain admin can manage only their own/assigned domains.
 */
export async function authorizeDomainBackupActor(
	request: Request,
): Promise<
	| { env: AppEnv; user: null; domain: null; error: NextResponse }
	| { env: AppEnv; user: Awaited<ReturnType<typeof requireUser>>; domain: null; error: null }
>;
export async function authorizeDomainBackupActor(
	request: Request,
	domainId: string,
): Promise<
	| { env: AppEnv; user: null; domain: null; error: NextResponse }
	| { env: AppEnv; user: Awaited<ReturnType<typeof requireUser>>; domain: { id: string; hostname: string }; error: null }
>;
export async function authorizeDomainBackupActor(
	request: Request,
	domainId?: string,
): Promise<
	| { env: AppEnv; user: null; domain: null; error: NextResponse }
	| { env: AppEnv; user: Awaited<ReturnType<typeof requireUser>>; domain: { id: string; hostname: string } | null; error: null }
> {
	const env = getEnv();
	let user: Awaited<ReturnType<typeof requireUser>>;
	try {
		user = await requireUser(env, request);
	} catch (error) {
		if (!(error instanceof UnauthorizedError)) throw error;
		return { env, user: null, domain: null, error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) } as const;
	}
	if (!isAdmin(user)) {
		return { env, user: null, domain: null, error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) } as const;
	}
	if (!domainId) {
		return { env, user, domain: null, error: null } as const;
	}
	if (isPrimaryAdmin(user)) {
		const [domain] = await getDb(env)
			.select({ id: domains.id, hostname: domains.hostname })
			.from(domains)
			.where(eq(domains.id, domainId))
			.limit(1);
		if (!domain) {
			return { env, user: null, domain: null, error: NextResponse.json({ error: "Domain not found" }, { status: 404 }) } as const;
		}
		return { env, user, domain, error: null } as const;
	}
	const domain = await domainVisibleToActor(env, user, domainId);
	if (!domain) {
		return { env, user: null, domain: null, error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) } as const;
	}
	return { env, user, domain: { id: domain.id, hostname: domain.hostname }, error: null } as const;
}
