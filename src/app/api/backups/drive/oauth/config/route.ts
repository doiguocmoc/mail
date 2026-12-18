import { NextResponse } from "next/server";
import { authorizeBackupAdmin } from "../../../admin";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getBackupGoogleClient, updateBackupGoogleClient } from "@/lib/backups/service";
import { buildGoogleRedirectUri, isBackupDriveEncryptionAvailable } from "@/lib/backups/google-drive";

export async function GET(request: Request) {
	const auth = await authorizeBackupAdmin(request);
	if (auth.error) return auth.error;
	const client = await getBackupGoogleClient(auth.env).catch(() => null);
	return NextResponse.json({
		clientId: client?.clientId ?? "",
		hasClientSecret: client?.hasClientSecret ?? false,
		redirectUri: buildGoogleRedirectUri(auth.env, request),
		encryptionAvailable: isBackupDriveEncryptionAvailable(auth.env),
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
	// An empty secret box keeps the saved secret while the client id stays; clearing the client id clears both.
	let nextSecret: string | null = clientSecretInput || null;
	if (!nextSecret && clientId) {
		const existing = await getBackupGoogleClient(auth.env).catch(() => null);
		if (existing) nextSecret = existing.clientSecret;
	}
	if (clientId && !nextSecret) return NextResponse.json({ error: "Enter the Google OAuth Client Secret" }, { status: 400 });
	await updateBackupGoogleClient(auth.env, { clientId: clientId || null, clientSecret: nextSecret });
	const saved = await getBackupGoogleClient(auth.env).catch(() => null);
	return NextResponse.json({
		clientId: saved?.clientId ?? "",
		hasClientSecret: saved?.hasClientSecret ?? false,
		redirectUri: buildGoogleRedirectUri(auth.env, request),
		encryptionAvailable: isBackupDriveEncryptionAvailable(auth.env),
	});
}
