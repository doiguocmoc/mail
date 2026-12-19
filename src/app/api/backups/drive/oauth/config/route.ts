import { NextResponse } from "next/server";
import { authorizeBackupAdmin } from "../../../admin";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getBackupGoogleClient, getBackupSettings, updateBackupGoogleClient } from "@/lib/backups/service";
import { buildGoogleRedirectUri, isBackupDriveEncryptionAvailable } from "@/lib/backups/google-drive";

export async function GET(request: Request) {
	const auth = await authorizeBackupAdmin(request);
	if (auth.error) return auth.error;
	const settings = await getBackupSettings(auth.env);
	let decryptError: string | null = null;
	if (settings?.googleClientId && settings?.googleClientSecret) {
		try {
			await getBackupGoogleClient(auth.env);
		} catch (error) {
			decryptError = error instanceof Error ? error.message : "The saved Google secret cannot be decrypted.";
		}
	}
	return NextResponse.json({
		clientId: settings?.googleClientId ?? "",
		hasClientSecret: Boolean(settings?.googleClientSecret),
		redirectUri: buildGoogleRedirectUri(auth.env, request),
		encryptionAvailable: isBackupDriveEncryptionAvailable(auth.env),
		decryptError,
	});
}

export async function PUT(request: Request) {
	const auth = await authorizeBackupAdmin(request);
	if (auth.error) return auth.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const body = (await request.json().catch(() => null)) as { clientId?: unknown; clientSecret?: unknown } | null;
	if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid Google OAuth settings" }, { status: 400 });
	const clientId = typeof body.clientId === "string" ? body.clientId.trim() : "";
	const clientSecretInput = typeof body.clientSecret === "string" ? body.clientSecret.trim() : "";
	if (clientId && (clientId.length < 10 || clientId.length > 255 || /\s/.test(clientId))) {
		return NextResponse.json({ error: "Enter a valid Google OAuth Client ID" }, { status: 400 });
	}
	if (clientSecretInput && (clientSecretInput.length < 6 || clientSecretInput.length > 500)) {
		return NextResponse.json({ error: "Enter a valid Google OAuth Client Secret" }, { status: 400 });
	}
	// Keep the saved secret only when the Client ID is unchanged; changing Client ID requires its own secret.
	let nextSecret: string | null = clientSecretInput || null;
	if (!nextSecret && clientId) {
		const existing = await getBackupGoogleClient(auth.env).catch(() => null);
		if (existing && existing.clientId === clientId) nextSecret = existing.clientSecret;
	}
	if (clientId && !nextSecret) return NextResponse.json({ error: "Enter the Google OAuth Client Secret" }, { status: 400 });
	try {
		await updateBackupGoogleClient(auth.env, { clientId: clientId || null, clientSecret: nextSecret });
		const saved = await getBackupSettings(auth.env);
		return NextResponse.json({
			clientId: saved?.googleClientId ?? "",
			hasClientSecret: Boolean(saved?.googleClientSecret),
			redirectUri: buildGoogleRedirectUri(auth.env, request),
			encryptionAvailable: isBackupDriveEncryptionAvailable(auth.env),
			decryptError: null,
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : "Could not save Google OAuth settings";
		return NextResponse.json({ error: message }, { status: 500 });
	}
}
