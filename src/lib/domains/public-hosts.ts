import { getDb } from "@/db";
import { domains, domainTrackingHosts } from "@/db/schema";

/** Normalizes a hostname Caddy asks about (lowercase, no trailing dot or port). */
export function normalizePublicHostname(value: string): string {
	return value.trim().toLowerCase().replace(/\.$/, "").replace(/:\d+$/, "");
}

export function webmailHostname(domainHostname: string, custom?: string | null): string {
	const configured = custom ? normalizePublicHostname(custom) : "";
	return configured || `mail.${domainHostname.trim().toLowerCase().replace(/\.$/, "")}`;
}

/**
 * Hostnames this installation may serve over HTTPS: every configured domain (apex and
 * `mail.<domain>`) plus each domain's read-receipt pixel host and the configured APP_URL host.
 * Caddy asks this list with On-Demand TLS, so adding a domain in Admin is enough to enable HTTPS
 * for it once its DNS points here; no Caddyfile edit is needed.
 */
export async function allowedPublicHostnames(env: AppEnv): Promise<Set<string>> {
	const db = getDb(env);
	const allowed = new Set<string>();
	const rows = await db
		.select({
			hostname: domains.hostname,
			webmailHostname: domains.webmailHostname,
			webmailSslEnabled: domains.webmailSslEnabled,
		})
		.from(domains);
	for (const row of rows) {
		if (!row.webmailSslEnabled) continue;
		const host = normalizePublicHostname(row.hostname);
		if (!host) continue;
		allowed.add(host);
		allowed.add(webmailHostname(host));
		if (row.webmailHostname) allowed.add(webmailHostname(host, row.webmailHostname));
	}
	try {
		const tracking = await db.select({ hostname: domainTrackingHosts.hostname }).from(domainTrackingHosts);
		for (const row of tracking) {
			const host = normalizePublicHostname(row.hostname);
			if (host) allowed.add(host);
		}
	} catch {
		// The tracking plugin's table may not be migrated yet.
	}
	const appUrl = env.APP_URL?.trim();
	if (appUrl) {
		try {
			allowed.add(normalizePublicHostname(new URL(appUrl).hostname));
		} catch {
			// Ignore a malformed APP_URL.
		}
	}
	return allowed;
}

export async function isAllowedPublicHostname(env: AppEnv, hostname: string): Promise<boolean> {
	const host = normalizePublicHostname(hostname);
	return !!host && (await allowedPublicHostnames(env)).has(host);
}
