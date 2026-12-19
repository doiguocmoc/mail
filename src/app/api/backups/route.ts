import { NextResponse } from "next/server";
import { listBackupDriveTargets, pruneAllDriveTargets } from "@/lib/backups/drive-targets";
import { getBackupConfigurationStatus } from "@/lib/backups/export";
import { buildGoogleRedirectUri, isBackupDriveEncryptionAvailable } from "@/lib/backups/google-drive";
import { runDatabaseBackup } from "@/lib/backups/runner";
import {
	createBackupRecord,
	getBackupGoogleClient,
	getBackupSettings,
	listBackups,
	updateBackupSettings,
} from "@/lib/backups/service";
import { authorizeBackupAdmin } from "./admin";
import { parseBackupSettingsInput } from "./utils";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";

function publicSettings(settings: Awaited<ReturnType<typeof getBackupSettings>>) {
	if (!settings) return settings;
	const { googleClientSecret: _secret, ...rest } = settings;
	void _secret;
	return rest;
}

export async function GET(request: Request) {
	const auth = await authorizeBackupAdmin(request);
	if (auth.error) return auth.error;
	const { env } = auth;
	try {
		const [settings, backupList, driveTargets] = await Promise.all([
			getBackupSettings(env),
			listBackups(env),
			listBackupDriveTargets(env),
		]);
		let decryptError: string | null = null;
		if (settings?.googleClientId && settings?.googleClientSecret) {
			try {
				await getBackupGoogleClient(env);
			} catch (error) {
				decryptError = error instanceof Error ? error.message : "The saved Google secret cannot be decrypted.";
			}
		}
		return NextResponse.json({
			settings: publicSettings(settings),
			backups: backupList,
			driveTargets,
			googleOAuth: {
				clientId: settings?.googleClientId ?? "",
				hasClientSecret: Boolean(settings?.googleClientSecret),
				redirectUri: buildGoogleRedirectUri(env, request),
				encryptionAvailable: isBackupDriveEncryptionAvailable(env),
				decryptError,
			},
			configuration: getBackupConfigurationStatus(env),
		});
	} catch {
		return NextResponse.json({ error: "Could not load backups" }, { status: 500 });
	}
}

export async function PUT(request: Request) {
	const auth = await authorizeBackupAdmin(request);
	if (auth.error) return auth.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const body = await request.json().catch(() => null);
	const input = parseBackupSettingsInput(body);
	if (!input) return NextResponse.json({ error: "Invalid backup settings" }, { status: 400 });
	try {
		const previous = await getBackupSettings(auth.env);
		await updateBackupSettings(auth.env, input);
		if (
			input.storageTarget === "google_drive" &&
			input.maxBackups !== null &&
			input.maxBackups !== (previous?.maxBackups ?? null)
		) {
			await pruneAllDriveTargets(auth.env, input.maxBackups);
		}
		return NextResponse.json({ ok: true });
	} catch {
		return NextResponse.json({ error: "Could not save backup settings" }, { status: 500 });
	}
}

export async function POST(request: Request) {
	const auth = await authorizeBackupAdmin(request);
	if (auth.error) return auth.error;
	const { env, user } = auth;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	try {
		const backupId = await createBackupRecord(env, "manual", user.id);
		await runDatabaseBackup(env, backupId);
		return NextResponse.json({ backupId });
	} catch (error) {
		const message = error instanceof Error ? error.message : "Failed to run backup";
		return NextResponse.json({ error: message }, { status: 400 });
	}
}
