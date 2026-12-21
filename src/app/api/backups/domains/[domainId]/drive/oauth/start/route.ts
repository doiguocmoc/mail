import { NextResponse } from "next/server";
import { getEffectiveDomainGoogleClient } from "@/lib/backups/domain-service";
import { buildGoogleAuthorizeUrl, buildGoogleRedirectUri } from "@/lib/backups/google-drive";
import { authorizeDomainBackupActor } from "../../../../admin";

const STATE_COOKIE = "lbkmail_backup_drive_oauth";
const STATE_MAX_AGE = 10 * 60;

type RouteContext = { params: Promise<{ domainId: string }> };

export async function GET(request: Request, { params }: RouteContext) {
	const { domainId } = await params;
	const auth = await authorizeDomainBackupActor(request, domainId);
	if (auth.error) return auth.error;
	const url = new URL(request.url);
	const name = (url.searchParams.get("name") ?? "").trim().slice(0, 120);
	const folder = (url.searchParams.get("folder") ?? "").trim().slice(0, 300);
	const subfolder = (url.searchParams.get("subfolder") ?? "").trim().slice(0, 120);
	const redirectUri = buildGoogleRedirectUri(auth.env, request);
	const origin = new URL(redirectUri).origin;
	const back = (queryParams: Record<string, string>) => {
		const target = new URL("/backups", origin);
		for (const [key, value] of Object.entries(queryParams)) if (value) target.searchParams.set(key, value);
		return NextResponse.redirect(target);
	};
	let client: Awaited<ReturnType<typeof getEffectiveDomainGoogleClient>>;
	try {
		client = await getEffectiveDomainGoogleClient(auth.env, auth.domain.id);
	} catch (error) {
		const message = error instanceof Error ? error.message : "Google OAuth settings are unreadable";
		return back({ driveError: message, domainId: auth.domain.id });
	}
	if (!client) {
		return back({ driveError: "Save the Google OAuth Client ID and Client Secret first", domainId: auth.domain.id });
	}
	const state = crypto.randomUUID();
	const pending = JSON.stringify({
		state,
		name,
		folder,
		subfolder,
		userId: auth.user.id,
		domainId: auth.domain.id,
	});
	const authorizeUrl = buildGoogleAuthorizeUrl({
		clientId: client.clientId,
		redirectUri,
		state,
	});
	const response = NextResponse.redirect(authorizeUrl);
	response.cookies.set(STATE_COOKIE, pending, {
		httpOnly: true,
		secure: origin.startsWith("https://"),
		sameSite: "lax",
		path: "/",
		maxAge: STATE_MAX_AGE,
	});
	return response;
}
