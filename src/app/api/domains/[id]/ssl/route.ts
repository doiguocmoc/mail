import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cloudflare";
import { requireUser } from "@/lib/auth/cookies";
import { canManageDomains } from "@/lib/auth/admin";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getDomainForUser } from "@/lib/domains/service";
import { checkWebmailSsl } from "@/lib/domains/webmail-ssl";

type Params = { params: Promise<{ id: string }> };

async function authorize(request: Request, id: string) {
	const env = getEnv();
	const user = await requireUser(env, request);
	if (!canManageDomains(user)) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
	const domain = await getDomainForUser(env, user.id, id);
	if (!domain) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
	return { domain };
}

export async function GET(request: Request, { params }: Params) {
	const { id } = await params;
	const access = await authorize(request, id);
	if (access.error) return access.error;
	return NextResponse.json(await checkWebmailSsl(access.domain.hostname, 12_000), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request, { params }: Params) {
	const { id } = await params;
	const access = await authorize(request, id);
	if (access.error) return access.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	return NextResponse.json(await checkWebmailSsl(access.domain.hostname, 45_000), { headers: { "Cache-Control": "no-store" } });
}
