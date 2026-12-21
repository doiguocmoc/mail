import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { domains, mailboxes } from "@/db/schema";
import { isApiKeyVerificationCached } from "@/lib/api/find-api-key";
import { authenticateApiKeyValue } from "@/lib/api/key-auth";
import type { ApiAuthResult } from "@/lib/api/key-auth-types";
import type { AppPasswordScope } from "@/lib/api/scopes";
import { apiKeyLookupPrefix } from "@/lib/api-keys";
import { getClientIp } from "@/lib/auth/client-ip";
import { getEmailAddress } from "@/lib/email/address";
import { enabledMailClientScopes } from "@/lib/mail-clients/config";
import { getMailboxAccessLevel } from "@/lib/mailboxes/access";
import { getMailboxDomainAddresses } from "@/lib/mailboxes/domain-addresses";

export type AppPasswordProtocol = "jmap" | "caldav" | "carddav" | "imap" | "submission";
export type AppPasswordCheck = { secret: string; protocol: AppPasswordProtocol; clientIp: string | null };

/** The stored scope that lets a key speak each protocol (`dav` covers CalDAV and CardDAV). */
const PROTOCOL_SCOPE: Record<AppPasswordProtocol, AppPasswordScope> = {
	jmap: "jmap",
	caldav: "dav",
	carddav: "dav",
	imap: "imap",
	submission: "submission",
};

/**
 * The scopes a new app password may carry on this server. In this fork, App
 * Passwords are scoped specifically to mail clients (`imap` and `submission`),
 * overriding commit 0156cccc for those protocols while keeping MCP, general API
 * keys, and passkeys disabled.
 */
export async function availableAppPasswordProtocols(_env: AppEnv): Promise<AppPasswordScope[]> {
	return enabledMailClientScopes();
}

// Per-IP failed-login tracking for IMAP/SMTP. Counting ONLY failures keeps
// cloud-sync clients (such as New Outlook) working smoothly across retries
// and shared IP pools while blocking brute-force password guessing.
const MAIL_AUTH_FAIL_WINDOW_MS = 10 * 60 * 1000;
const MAIL_AUTH_MAX_FAILS_PER_IP = 30;
const MAIL_AUTH_MAX_FAILS_PER_USER = 15;
const mailAuthFailBuckets = new Map<string, { count: number; resetAt: number }>();

function checkFailBucket(key: string, max: number): boolean {
	const now = Date.now();
	const entry = mailAuthFailBuckets.get(key);
	if (!entry || entry.resetAt <= now) return true;
	return entry.count < max;
}

function recordFailBucket(key: string): void {
	const now = Date.now();
	const entry = mailAuthFailBuckets.get(key);
	if (!entry || entry.resetAt <= now) {
		mailAuthFailBuckets.set(key, { count: 1, resetAt: now + MAIL_AUTH_FAIL_WINDOW_MS });
	} else {
		entry.count += 1;
	}
	if (mailAuthFailBuckets.size > 5000) {
		for (const [k, v] of mailAuthFailBuckets) {
			if (v.resetAt <= now) mailAuthFailBuckets.delete(k);
		}
	}
}

export type MailClientAuthResult = {
	auth: ApiAuthResult;
	/** Mailboxes this credential may access (never empty). */
	accessibleMailboxIds: string[];
	/** Preferred root mailbox (matches the username email when possible, else first accessible). */
	primaryMailboxId: string;
	/** Login username normalized to lower-case email if valid. */
	loginAddress: string;
};

/**
 * Authenticate an IMAP or SMTP Submission client using an App Password
 * (`api_keys.kind = 'app'`, scope `imap` or `submission`). Account passwords
 * are never accepted here so 2FA remains enforced and credentials stay
 * revocable per device.
 */
export async function authenticateMailClient(
	env: AppEnv,
	input: { username: string; password: string; protocol: "imap" | "submission"; clientIp: string | null },
): Promise<MailClientAuthResult | "throttled" | null> {
	const ipKey = input.clientIp ? `ip:${ipBucket(input.clientIp)}` : null;
	const username = input.username.trim().toLowerCase();
	const userKey = username ? `user:${username}` : null;
	if ((ipKey && !checkFailBucket(ipKey, MAIL_AUTH_MAX_FAILS_PER_IP)) || (userKey && !checkFailBucket(userKey, MAIL_AUTH_MAX_FAILS_PER_USER))) {
		return "throttled";
	}
	const secret = input.password.replace(/[\s-]/g, "");
	if (!secret) {
		if (ipKey) recordFailBucket(ipKey);
		if (userKey) recordFailBucket(userKey);
		return null;
	}
	const auth = await authenticateAppPassword(env, { secret, protocol: input.protocol, clientIp: input.clientIp });
	if (!auth) {
		if (ipKey) recordFailBucket(ipKey);
		if (userKey) recordFailBucket(userKey);
		return null;
	}
	const db = getDb(env);
	// Find accessible mailboxes respecting the app password's mailbox scope.
	const allOwned = await db
		.select({
			id: mailboxes.id,
			localPart: mailboxes.localPart,
			hostname: domains.hostname,
			domainId: mailboxes.domainId,
			useAllDomains: mailboxes.useAllDomains,
			type: mailboxes.type,
			disabled: mailboxes.disabled,
		})
		.from(mailboxes)
		.innerJoin(domains, eq(mailboxes.domainId, domains.id))
		.where(eq(mailboxes.userId, auth.userId));

	const candidateIds = auth.mailboxIds?.length ? auth.mailboxIds : allOwned.map((m) => m.id);
	const accessibleMailboxIds: string[] = [];
	const seen = new Set<string>();
	let primaryMailboxId: string | null = null;
	const requestedEmail = getEmailAddress(username);

	for (const id of candidateIds) {
		if (seen.has(id)) continue;
		const level = await getMailboxAccessLevel(db, auth.user, id);
		if (input.protocol === "imap" ? !level?.canRead : !level?.canSendOnBehalf) continue;
		seen.add(id);
		accessibleMailboxIds.push(id);
		if (!primaryMailboxId) {
			const [box] = await db
				.select({
					id: mailboxes.id,
					localPart: mailboxes.localPart,
					domainId: mailboxes.domainId,
					useAllDomains: mailboxes.useAllDomains,
					hostname: domains.hostname,
				})
				.from(mailboxes)
				.innerJoin(domains, eq(mailboxes.domainId, domains.id))
				.where(eq(mailboxes.id, id))
				.limit(1);
			if (box) {
				if (requestedEmail && requestedEmail.includes("@")) {
					const addresses = await getMailboxDomainAddresses(db, box);
					if (addresses.includes(requestedEmail)) primaryMailboxId = id;
				}
			}
		}
	}
	if (!accessibleMailboxIds.length) return null;
	if (!primaryMailboxId) primaryMailboxId = accessibleMailboxIds[0];

	return {
		auth,
		accessibleMailboxIds,
		primaryMailboxId,
		loginAddress: requestedEmail || auth.email.toLowerCase(),
	};
}

/**
 * Check an app password for one protocol. Null on any failure, and never says
 * why. Only `kind = 'app'` keys count, and only when they carry the protocol's
 * scope, so older JMAP keys, device keys and API keys cannot be used here.
 * Spaces and dashes are dropped first because the password is shown in groups.
 * The account password is never accepted.
 */
export async function authenticateAppPassword(env: AppEnv, check: AppPasswordCheck): Promise<ApiAuthResult | null> {
	const secret = check.secret.replace(/[\s-]/g, "");
	if (!secret) return null;
	return authenticateApiKeyValue(env, secret, {
		kind: "app",
		scope: PROTOCOL_SCOPE[check.protocol],
		usage: { protocol: check.protocol, ip: check.clientIp },
	});
}

function isLoopback(ip: string | null): boolean {
	return !!ip && (ip === "::1" || ip.startsWith("127.") || ip.startsWith("::ffff:127."));
}

/**
 * Whether a request reached us over TLS. The Node server speaks HTTP behind a
 * reverse proxy, so it counts a TLS-terminating proxy it was told to trust
 * (`TRUST_PROXY`, last `x-forwarded-proto` hop) or local development: a
 * loopback client talking to a loopback Host.
 */
export function isSecureAppPasswordTransport(_env: Pick<AppEnv, "LBKMAIL_RUNTIME">, request: Request): boolean {
	const trustProxy = ["1", "true", "yes"].includes((process.env.TRUST_PROXY ?? "").toLowerCase());
	const hop = request.headers.get("x-forwarded-proto")?.split(",").at(-1)?.trim().toLowerCase();
	if (trustProxy && hop === "https") return true;
	return isLoopback(getClientIp(request)) && isLoopbackHost(request.headers.get("host") ?? new URL(request.url).host);
}

function isLoopbackHost(host: string): boolean {
	const name = host.trim().toLowerCase().replace(/:\d+$/, "");
	return name === "localhost" || name === "127.0.0.1" || name === "[::1]";
}

/** The password half of a Basic header, or null for anything else. Bearer is not accepted. */
export function basicPassword(request: Request): string | null {
	const header = request.headers.get("Authorization") ?? "";
	if (!/^basic\s/i.test(header)) return null;
	let decoded: string;
	try {
		decoded = new TextDecoder().decode(Uint8Array.from(atob(header.slice(6).trim()), (char) => char.charCodeAt(0)));
	} catch {
		return null;
	}
	const separator = decoded.indexOf(":");
	// The username is ignored; the password identifies the account.
	return separator < 0 ? null : decoded.slice(separator + 1);
}

/** An IPv4 address, or the first 64 bits of an IPv6 one, so a client cannot dodge the limit by rotating addresses in its /64. */
function ipBucket(ip: string): string {
	const text = ip.trim().replace(/^\[|\]$/g, "").replace(/%.*$/, "").toLowerCase();
	const mapped = text.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
	if (mapped) return mapped[1];
	if (!text.includes(":")) return text;
	const [head, tail = ""] = text.split("::");
	const left = head ? head.split(":") : [];
	const right = tail ? tail.split(":") : [];
	const groups = text.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
	return groups.slice(0, 4).map((group) => (Number.parseInt(group || "0", 16) || 0).toString(16)).join(":") + "::/64";
}

/**
 * The limiter bucket for one guess. By client IP when there is one. Without an
 * IP (no trusted proxy header) everyone must not share a bucket, so it falls
 * back to the key being guessed: its stored lookup prefix is the front of the
 * secret, which every guess at that key shares.
 */
export function appPasswordGuessKey(ip: string | null, secret: string): string {
	return ip ? `app-auth:ip:${ipBucket(ip)}` : `app-auth:key:${apiKeyLookupPrefix(secret)}`;
}

/**
 * Spend one guess from the budget unless this isolate verified the secret
 * recently (a working client hits the cache and never spends). False when the
 * budget is spent. A limiter that is missing or throws lets the request through.
 */
export async function allowAppPasswordGuess(env: AppEnv, request: Request, password: string, kind?: "app"): Promise<boolean> {
	if (await isApiKeyVerificationCached(password, kind)) return true;
	const limiter = env.DEVICE_LOGIN_RATE_LIMIT ?? env.LOGIN_RATE_LIMIT;
	if (!limiter) return true;
	try {
		return (await limiter.limit({ key: appPasswordGuessKey(getClientIp(request), password) })).success;
	} catch (error) {
		console.warn("App password rate limiter unavailable", error);
		return true;
	}
}

/**
 * HTTP Basic check for the protocols that run over HTTP. Credentials sent over
 * plain HTTP are refused before any lookup (`"insecure"`). A password this
 * isolate has not verified recently is a guess, so it spends the per-IP budget
 * first (`"throttled"` when spent); a working client hits the cache and does not.
 */
export async function authenticateAppPasswordRequest(
	env: AppEnv,
	request: Request,
	protocol: "caldav" | "carddav",
): Promise<ApiAuthResult | "insecure" | "throttled" | null> {
	if (!isSecureAppPasswordTransport(env, request)) {
		console.warn("App password refused: the request did not arrive over HTTPS");
		return "insecure";
	}
	const secret = basicPassword(request)?.replace(/[\s-]/g, "");
	if (!secret) return null;
	if (!(await allowAppPasswordGuess(env, request, secret, "app"))) return "throttled";
	return authenticateAppPassword(env, { secret, protocol, clientIp: getClientIp(request) });
}
