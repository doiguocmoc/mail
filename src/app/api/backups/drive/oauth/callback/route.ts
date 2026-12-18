import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { authorizeBackupAdmin } from "../../../admin";
import { createBackupDriveTarget } from "@/lib/backups/drive-targets";
import { getBackupGoogleClient } from "@/lib/backups/service";
import {
	buildGoogleRedirectUri,
	exchangeGoogleCode,
	parseDriveFolderId,
	testDriveFolderAccess,
} from "@/lib/backups/google-drive";

const STATE_COOKIE = "lbkmail_backup_drive_oauth";

function backToBackups(env: Pick<AppEnv, "APP_URL">, request: Request, params: Record<string, string>) {
	const origin = new URL(buildGoogleRedirectUri(env, request)).origin;
	const url = new URL("/backups", origin);
	for (const [key, value] of Object.entries(params)) if (value) url.searchParams.set(key, value);
	return NextResponse.redirect(url);
}

export async function GET(request: Request) {
	const auth = await authorizeBackupAdmin(request);
	if (auth.error) return auth.error;
	const jar = await cookies();
	const rawPending = jar.get(STATE_COOKIE)?.value;
	const clearCookie = (response: NextResponse) => {
		response.cookies.set(STATE_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
		return response;
	};
	if (!rawPending) return backToBackups(auth.env, request, { driveError: "Google Drive sign-in expired. Start again." });
	let pending: { state?: string; name?: string; folder?: string; subfolder?: string; userId?: string };
	try {
		pending = JSON.parse(rawPending) as typeof pending;
	} catch {
		return clearCookie(backToBackups(auth.env, request, { driveError: "Google Drive sign-in state was invalid. Start again." }));
	}
	const url = new URL(request.url);
	const oauthError = url.searchParams.get("error");
	if (oauthError) {
		return clearCookie(backToBackups(auth.env, request, { driveError: url.searchParams.get("error_description") || oauthError }));
	}
	const code = url.searchParams.get("code") ?? "";
	const state = url.searchParams.get("state") ?? "";
	if (!code || !state || !pending.state || state !== pending.state) {
		return clearCookie(backToBackups(auth.env, request, { driveError: "Google Drive sign-in could not be verified. Start again." }));
	}
	if (pending.userId && pending.userId !== auth.user.id) {
		return clearCookie(backToBackups(auth.env, request, { driveError: "Google Drive sign-in belongs to another account." }));
	}
	try {
		const client = await getBackupGoogleClient(auth.env);
		if (!client) throw new Error("Save the Google OAuth Client ID and Client Secret first");
		const credentials = await exchangeGoogleCode({
			clientId: client.clientId,
			clientSecret: client.clientSecret,
			code,
			redirectUri: buildGoogleRedirectUri(auth.env, request),
		});
		const folderId = parseDriveFolderId(pending.folder);
		const folder = await testDriveFolderAccess(credentials.accessToken as string, folderId);
		const label = pending.name?.trim() || credentials.email || folder.name || "Google Drive";
		const subfolder = pending.subfolder?.trim() || null;
		await createBackupDriveTarget(auth.env, {
			name: label.slice(0, 120),
			accountEmail: credentials.email ?? null,
			folderId: folder.id,
			subfolder,
			credentials,
		});
		return clearCookie(backToBackups(auth.env, request, { drive: "connected" }));
	} catch (error) {
		const message = error instanceof Error ? error.message : "Could not connect Google Drive";
		return clearCookie(backToBackups(auth.env, request, { driveError: message }));
	}
}
