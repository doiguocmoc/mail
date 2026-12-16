import type { IncomingHttpHeaders } from "node:http";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";

/**
 * The Worker refuses realtime upgrades whose Origin is not the app's own (worker.ts); the Node server
 * must too, since the SameSite=Lax session cookie still rides a same-site, cross-origin handshake.
 * The expected origin is APP_URL when set, otherwise the Host header (https when a trusted proxy says so).
 */
export function isRealtimeOriginAllowed(headers: IncomingHttpHeaders, options: { appUrl?: string; trustProxy: boolean }): boolean {
	const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
	const forwardedProto = options.trustProxy ? first(headers["x-forwarded-proto"])?.split(",")[0]?.trim() : undefined;
	const forwarded = new Headers();
	for (const name of ["origin", "sec-fetch-site", "authorization"]) {
		const value = first(headers[name]);
		if (value) forwarded.set(name, value);
	}
	const bases = new Set<string>();
	if (options.appUrl) {
		try { bases.add(new URL(options.appUrl).origin); } catch { /* ignore malformed APP_URL */ }
	}
	const host = first(headers.host);
	if (host) {
		const base = `${forwardedProto === "https" ? "https" : forwardedProto === "http" ? "http" : "http"}://${host}`;
		try { bases.add(new URL(base).origin); } catch { /* ignore malformed Host */ }
	}
	for (const base of bases) {
		if (hasValidSessionMutationOrigin(new Request(`${base}/api/realtime`, { headers: forwarded }), base)) return true;
	}
	return false;
}
