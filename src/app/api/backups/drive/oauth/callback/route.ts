import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { authorizeBackupAdmin } from "../../../admin";
import { authorizeDomainBackupActor } from "../../../domains/admin";
import { getEffectiveDomainGoogleClient } from "@/lib/backups/domain-service";
import { createBackupDriveTarget, normalizeDriveSubfolder } from "@/lib/backups/drive-targets";
import { getBackupGoogleClient } from "@/lib/backups/service";
import {
	buildGoogleRedirectUri,
	exchangeGoogleCode,
	parseDriveFolderId,
	testDriveFolderAccess,
} from "@/lib/backups/google-drive";

const STATE_COOKIE = "lbkmail_backup_drive_oauth";

function statesMatch(expected: string, actual: string): boolean {
	const a = Buffer.from(expected, "utf8");
	const b = Buffer.from(actual, "utf8");
	return a.length === b.length && timingSafeEqual(a, b);
}

function backToBackups(env: Pick<AppEnv, "APP_URL">, request: Request, params: Record<string, string>) {
	const origin = new URL(buildGoogleRedirectUri(env, request)).origin;
	const url = new URL("/backups", origin);
	for (const [key, value] of Object.entries(params)) if (value) url.searchParams.set(key, value);
	return NextResponse.redirect(url);
}

type PendingOAuth = { state?: string; name?: string; folder?: string; subfolder?: string; userId?: string; domainId?: string };

export async function GET(request: Request) {
	const jar = await cookies();
	const rawPending = jar.get(STATE_COOKIE)?.value;
	let pending: PendingOAuth | null = null;
	if (rawPending) {
		try {
			pending = JSON.parse(rawPending) as PendingOAuth;
		} catch {
			pending = null;
		}
	}
	const domainId = typeof pending?.domainId === "string" && pending.domainId.trim() ? pending.domainId.trim() : null;
	const auth = domainId
		? await authorizeDomainBackupActor(request, domainId)
		: await authorizeBackupAdmin(request);
	if (auth.error) return auth.error;

	const redirectUri = buildGoogleRedirectUri(auth.env, request);
	const isSecure = redirectUri.startsWith("https://");
	const clearCookie = (response: NextResponse) => {
		response.cookies.set(STATE_COOKIE, "", {
			httpOnly: true,
			secure: isSecure,
			sameSite: "lax",
			path: "/",
			maxAge: 0,
		});
		return response;
	};
	const domainParams: Record<string, string> = domainId ? { domainId } : {};

	if (!rawPending) {
		return backToBackups(auth.env, request, { driveError: "Google Drive sign-in expired. Start again." });
	}
	if (!pending) {
		return clearCookie(backToBackups(auth.env, request, { driveError: "Google Drive sign-in state was invalid. Start again." }));
	}
	const url = new URL(request.url);
	const oauthError = url.searchParams.get("error");
	if (oauthError) {
		return clearCookie(backToBackups(auth.env, request, { driveError: url.searchParams.get("error_description") || oauthError, ...domainParams }));
	}
	const code = url.searchParams.get("code") ?? "";
	const state = url.searchParams.get("state") ?? "";
	if (!code || !state || !pending.state || !statesMatch(pending.state, state)) {
		return clearCookie(backToBackups(auth.env, request, { driveError: "Google Drive sign-in could not be verified. Start again.", ...domainParams }));
	}
	if (pending.userId && pending.userId !== auth.user.id) {
		return clearCookie(backToBackups(auth.env, request, { driveError: "Google Drive sign-in belongs to another account.", ...domainParams }));
	}
	try {
		const client = domainId
			? await getEffectiveDomainGoogleClient(auth.env, domainId)
			: await getBackupGoogleClient(auth.env);
		if (!client) throw new Error("Save the Google OAuth Client ID and Client Secret first");
		const credentials = await exchangeGoogleCode({
			clientId: client.clientId,
			clientSecret: client.clientSecret,
			code,
			redirectUri,
		});
		const folderId = parseDriveFolderId(pending.folder);
		const folder = await testDriveFolderAccess(credentials.accessToken as string, folderId);
		const label = pending.name?.trim() || credentials.email || folder.name || "Google Drive";
		const subfolder = normalizeDriveSubfolder(pending.subfolder);
		await createBackupDriveTarget(auth.env, {
			domainId,
			name: label.slice(0, 120),
			accountEmail: credentials.email ?? null,
			folderId: folder.id,
			subfolder,
			credentials,
		});
		return clearCookie(backToBackups(auth.env, request, { drive: "connected", ...domainParams }));
	} catch (error) {
		const message = error instanceof Error ? error.message : "Could not connect Google Drive";
		return clearCookie(backToBackups(auth.env, request, { driveError: message, ...domainParams }));
	}
}
