import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { domains } from "@/db/schema";
import { getEnv } from "@/lib/env";
import { requireUser } from "@/lib/auth/cookies";
import { canManageDomains } from "@/lib/auth/admin";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getDomainForUser } from "@/lib/domains/service";
import { clearProviderStates, readProviderState } from "@/lib/domains/provider-state";
import { connectorQuery, mailConnector } from "@/lib/mail-connectors/registry";
import { isMailProvider } from "@/lib/mail-connectors/providers";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({ provider: z.string().refine((value) => isMailProvider(value, "sending")), replaceMx: z.boolean().optional() });

/** Chooses what sends mail for this domain. */
export async function PUT(request: Request, { params }: Params) {
	const { id } = await params;
	const env = getEnv();
	const user = await requireUser(env, request);
	if (!canManageDomains(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const domain = await getDomainForUser(env, user.id, id);
	if (!domain) return NextResponse.json({ error: "Not found" }, { status: 404 });
	const parsed = schema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return NextResponse.json({ error: "Unknown sending provider" }, { status: 400 });
	const { provider } = parsed.data;

	await getDb(env)
		.update(domains)
		.set({ sendingProvider: provider })
		.where(eq(domains.id, domain.id));

	const updated = await getDomainForUser(env, user.id, id);
	return NextResponse.json({ domain: updated }, { headers: { "Cache-Control": "no-store" } });
}

/** Which providers have leftover configuration for this domain (null = could not tell). */
export async function GET(request: Request, { params }: Params) {
	const { id } = await params;
	const env = getEnv();
	const user = await requireUser(env, request);
	const domain = await getDomainForUser(env, user.id, id);
	if (!domain) return NextResponse.json({ error: "Not found" }, { status: 404 });
	const [resendStatus, ses] = await Promise.all([
		readProviderState(env, domain, "resend-status", () => connectorQuery<string | null>(env, "resend", "domainStatus", null, domain)),
		readProviderState(env, domain, "ses-identity", () => connectorQuery<{ registered: boolean; verified: boolean } | null>(env, "ses", "identity", null, domain)),
	]);
	const resend = resendStatus === null ? null : resendStatus !== "not_registered";
	return NextResponse.json({ resend, resendStatus, ses: ses === null ? null : ses.registered, sesVerified: ses?.verified ?? null }, { headers: { "Cache-Control": "no-store" } });
}

const removeSchema = z.object({ target: z.string().refine((value) => value !== "none" && isMailProvider(value, "sending")) });

/** Removes the config of a provider this domain is not using. */
export async function DELETE(request: Request, { params }: Params) {
	const { id } = await params;
	const env = getEnv();
	const user = await requireUser(env, request);
	if (!canManageDomains(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const domain = await getDomainForUser(env, user.id, id);
	if (!domain) return NextResponse.json({ error: "Not found" }, { status: 404 });
	const parsed = removeSchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return NextResponse.json({ error: "Unknown provider" }, { status: 400 });
	if (parsed.data.target === domain.sendingProvider) {
		return NextResponse.json({ error: "Switch to another provider before removing this one" }, { status: 400 });
	}
	try {
		const { connector, host } = mailConnector(env, parsed.data.target);
		await connector.sending.remove(host, domain);
		return NextResponse.json({ ok: true });
	} catch (error) {
		return NextResponse.json({ error: error instanceof Error ? error.message : "Could not remove configuration" }, { status: 502 });
	} finally {
		await clearProviderStates(env, domain.id);
	}
}
