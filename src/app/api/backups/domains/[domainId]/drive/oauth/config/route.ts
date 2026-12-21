import { NextResponse } from "next/server";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import {
	getDomainOAuthInfo,
	getOwnDomainGoogleClient,
	updateDomainBackupGoogleClient,
} from "@/lib/backups/domain-service";
import { authorizeDomainBackupActor } from "../../../../admin";

type RouteContext = { params: Promise<{ domainId: string }> };

export async function PUT(request: Request, { params }: RouteContext) {
	const { domainId } = await params;
	const auth = await authorizeDomainBackupActor(request, domainId);
	if (auth.error) return auth.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const body = (await request.json().catch(() => null)) as { clientId?: unknown; clientSecret?: unknown } | null;
	if (!body || typeof body !== "object") {
		return NextResponse.json({ error: "Invalid Google OAuth settings" }, { status: 400 });
	}
	const clientId = typeof body.clientId === "string" ? body.clientId.trim() : "";
	const clientSecretInput = typeof body.clientSecret === "string" ? body.clientSecret.trim() : "";
	if (clientId && (clientId.length < 10 || clientId.length > 255 || /\s/.test(clientId))) {
		return NextResponse.json({ error: "Enter a valid Google OAuth Client ID" }, { status: 400 });
	}
	if (clientSecretInput && (clientSecretInput.length < 6 || clientSecretInput.length > 500)) {
		return NextResponse.json({ error: "Enter a valid Google OAuth Client Secret" }, { status: 400 });
	}
	let nextSecret: string | null = clientSecretInput || null;
	if (!nextSecret && clientId) {
		const existing = await getOwnDomainGoogleClient(auth.env, auth.domain.id).catch(() => null);
		if (existing && existing.clientId === clientId) nextSecret = existing.clientSecret;
	}
	if (clientId && !nextSecret) {
		return NextResponse.json({ error: "Enter the Google OAuth Client Secret" }, { status: 400 });
	}
	try {
		await updateDomainBackupGoogleClient(auth.env, auth.domain.id, {
			clientId: clientId || null,
			clientSecret: nextSecret,
		});
		return NextResponse.json({ googleOAuth: await getDomainOAuthInfo(auth.env, auth.domain.id) });
	} catch (error) {
		const message = error instanceof Error ? error.message : "Could not save Google OAuth settings";
		return NextResponse.json({ error: message }, { status: 500 });
	}
}
