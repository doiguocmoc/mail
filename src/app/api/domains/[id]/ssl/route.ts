import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getEnv } from "@/lib/env";
import { requireUser } from "@/lib/auth/cookies";
import { canManageDomains } from "@/lib/auth/admin";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getDb } from "@/db";
import { domains } from "@/db/schema";
import { getDomainForUser } from "@/lib/domains/service";
import { isValidHostname, normalizeHostname } from "@/lib/domains/utils";
import { webmailHostname } from "@/lib/domains/public-hosts";
import { checkWebmailSsl } from "@/lib/domains/webmail-ssl";

type Params = { params: Promise<{ id: string }> };

async function authorize(request: Request, id: string) {
	const env = getEnv();
	const user = await requireUser(env, request);
	if (!canManageDomains(user)) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
	const domain = await getDomainForUser(env, user.id, id);
	if (!domain) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
	return { env, domain };
}

export async function GET(request: Request, { params }: Params) {
	const { id } = await params;
	const access = await authorize(request, id);
	if ("error" in access) return access.error;
	if (!access.domain.webmailSslEnabled) {
		const hostname = webmailHostname(access.domain.hostname, access.domain.webmailHostname);
		return NextResponse.json(
			{ hostname, url: `https://${hostname}`, ssl: "pending", reason: "dns" },
			{ headers: { "Cache-Control": "no-store" } },
		);
	}
	return NextResponse.json(
		await checkWebmailSsl(access.domain.hostname, { custom: access.domain.webmailHostname, timeoutMs: 12_000 }),
		{ headers: { "Cache-Control": "no-store" } },
	);
}

export async function POST(request: Request, { params }: Params) {
	const { id } = await params;
	const access = await authorize(request, id);
	if ("error" in access) return access.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const db = getDb(access.env);
	await db.update(domains).set({ webmailSslEnabled: true }).where(eq(domains.id, access.domain.id));
	const result = await checkWebmailSsl(access.domain.hostname, { custom: access.domain.webmailHostname, timeoutMs: 45_000 });
	if (result.ssl !== "active") {
		await db.update(domains).set({ webmailSslEnabled: false }).where(eq(domains.id, access.domain.id));
	}
	return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}

/** Saves a custom webmail hostname for the domain (empty or null restores mail.<domain>). */
export async function PATCH(request: Request, { params }: Params) {
	const { id } = await params;
	const access = await authorize(request, id);
	if ("error" in access) return access.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const body = (await request.json().catch(() => null)) as { hostname?: unknown } | null;
	if (typeof body?.hostname !== "string") return NextResponse.json({ error: "hostname is required" }, { status: 400 });
	const raw = body.hostname.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
	const normalized = raw ? normalizeHostname(raw) : null;
	if (normalized && !isValidHostname(normalized)) {
		return NextResponse.json({ error: "Enter a valid hostname, such as webmail.example.com" }, { status: 400 });
	}
	const db = getDb(access.env);
	if (normalized) {
		const rows = await db
			.select({ id: domains.id, hostname: domains.hostname, webmailHostname: domains.webmailHostname })
			.from(domains);
		const clash = rows.find(
			(row) => row.id !== access.domain.id && (row.hostname.toLowerCase() === normalized || row.webmailHostname?.toLowerCase() === normalized),
		);
		if (clash) return NextResponse.json({ error: "This hostname is already used by another domain" }, { status: 409 });
	}
	await db.update(domains).set({ webmailHostname: normalized, webmailSslEnabled: false }).where(eq(domains.id, access.domain.id));
	const nextHost = webmailHostname(access.domain.hostname, normalized);
	return NextResponse.json(
		{ hostname: nextHost, url: `https://${nextHost}`, ssl: "pending", reason: "dns" },
		{ headers: { "Cache-Control": "no-store" } },
	);
}
