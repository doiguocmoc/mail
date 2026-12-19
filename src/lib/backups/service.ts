import { and, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { getDb } from "@/db";
import { backupDriveTargets, backups, backupSettings } from "@/db/schema";
import { newId } from "@/lib/ids";
import type { BackupScheduleType, BackupStorageTarget, BackupTableGroupId } from "./types";
import { BACKUP_SETTINGS_ID, getUtcDayBounds, isBackupDue } from "./utils";
import { parseExcludedBackupTableGroups } from "./table-groups";
import { openGoogleText, sealGoogleText } from "./google-drive";

export async function getBackupSettings(env: AppEnv) {
	const db = getDb(env);
	const [settings] = await db
		.select()
		.from(backupSettings)
		.where(eq(backupSettings.id, BACKUP_SETTINGS_ID))
		.limit(1);
	if (!settings) return undefined;
	return {
		...settings,
		storageTarget: (settings.storageTarget === "google_drive" ? "google_drive" : "vps") as BackupStorageTarget,
		excludedTableGroups: parseExcludedBackupTableGroups(settings.excludedTableGroups),
		googleClientId: settings.googleClientId ?? null,
		googleClientSecret: settings.googleClientSecret ?? null,
	};
}

/** A backup normally finishes in minutes; one still queued or running after this was killed with its Worker. */
const STUCK_BACKUP_MS = 30 * 60_000;

/**
 * Marks backups that never finished as failed. A run killed mid-way (memory, deploy, timeout) cannot record its own
 * failure, and a `running` row is never reaped by retention nor deletable, so it would stay in progress forever.
 */
export async function failStuckBackups(env: AppEnv, now = new Date()): Promise<void> {
	await getDb(env)
		.update(backups)
		.set({ status: "failed", error: "The backup did not finish (the run was stopped before it could report).", completedAt: now })
		.where(and(inArray(backups.status, ["queued", "running"]), lt(backups.createdAt, new Date(now.getTime() - STUCK_BACKUP_MS))));
}

export async function listBackups(env: AppEnv) {
	await failStuckBackups(env);
	return getDb(env).select().from(backups).orderBy(desc(backups.createdAt)).limit(100);
}

export async function createBackupRecord(
	env: AppEnv,
	trigger: "manual" | "scheduled",
	createdByUserId?: string,
) {
	const id = newId("bak");
	await getDb(env).insert(backups).values({
		id,
		trigger,
		createdByUserId: createdByUserId ?? null,
	});
	return id;
}

export async function createScheduledBackupIfDue(env: AppEnv, now: Date): Promise<string | null> {
	const settings = await getBackupSettings(env);
	if (!settings?.enabled) return null;
	if (!isBackupDue(settings.scheduleType as BackupScheduleType, settings.scheduleValue, now)) return null;

	const { start, end } = getUtcDayBounds(now);
	const existing = await getDb(env)
		.select({ id: backups.id })
		.from(backups)
		.where(
			and(
				eq(backups.trigger, "scheduled"),
				inArray(backups.status, ["queued", "running", "completed"]),
				gte(backups.createdAt, new Date(start)),
				lt(backups.createdAt, new Date(end)),
			),
		)
		.limit(1);
	if (existing.length) return null;
	return createBackupRecord(env, "scheduled");
}

export async function updateBackupSettings(
	env: AppEnv,
	input: {
		enabled: boolean;
		scheduleType: BackupScheduleType;
		scheduleValue: number | null;
		retentionEnabled: boolean;
		retentionDays: number;
		maxBackups: number | null;
		storageTarget?: BackupStorageTarget;
		excludedTableGroups: BackupTableGroupId[];
	},
) {
	const { excludedTableGroups, storageTarget, ...settings } = input;
	const existing = storageTarget === undefined ? await getBackupSettings(env) : undefined;
	const nextStorageTarget: BackupStorageTarget = storageTarget ?? existing?.storageTarget ?? "vps";
	await getDb(env)
		.update(backupSettings)
		.set({
			...settings,
			storageTarget: nextStorageTarget,
			excludedTableGroups: JSON.stringify(excludedTableGroups),
			updatedAt: new Date(),
		})
		.where(eq(backupSettings.id, BACKUP_SETTINGS_ID));
	if (nextStorageTarget === "vps" && settings.maxBackups !== null) {
		await pruneLocalBackupsToLimit(env, settings.maxBackups);
	}
}

/** Saves the Google OAuth client used by the Backup settings "Connect Google Drive" flow. */
export async function updateBackupGoogleClient(
	env: AppEnv,
	input: { clientId: string | null; clientSecret: string | null },
): Promise<void> {
	const db = getDb(env);
	const sealedSecret = input.clientSecret ? await sealGoogleText(env, input.clientSecret, "backup-google-client") : null;
	const now = new Date();
	const [existing] = await db
		.select({ id: backupSettings.id })
		.from(backupSettings)
		.where(eq(backupSettings.id, BACKUP_SETTINGS_ID))
		.limit(1);
	if (!existing) {
		await db.insert(backupSettings).values({
			id: BACKUP_SETTINGS_ID,
			enabled: false,
			scheduleType: "daily",
			scheduleValue: null,
			retentionEnabled: false,
			retentionDays: 30,
			maxBackups: null,
			storageTarget: "vps",
			googleClientId: input.clientId || null,
			googleClientSecret: sealedSecret,
			excludedTableGroups: "[]",
			updatedAt: now,
		});
		return;
	}
	await db
		.update(backupSettings)
		.set({
			googleClientId: input.clientId || null,
			googleClientSecret: sealedSecret,
			updatedAt: now,
		})
		.where(eq(backupSettings.id, BACKUP_SETTINGS_ID));
}

/** Returns the Google OAuth client, decrypting its secret; null when not configured. */
export async function getBackupGoogleClient(
	env: AppEnv,
): Promise<{ clientId: string; clientSecret: string; hasClientSecret: boolean; redirectUri: string } | null> {
	const settings = await getBackupSettings(env);
	const clientId = settings?.googleClientId?.trim() || "";
	const storedSecret = settings?.googleClientSecret?.trim() || "";
	if (!clientId || !storedSecret) return null;
	const clientSecret = await openGoogleText(env, storedSecret, "backup-google-client");
	return { clientId, clientSecret, hasClientSecret: true, redirectUri: "" };
}

export async function deleteBackup(env: AppEnv, id: string): Promise<boolean> {
	const db = getDb(env);
	await failStuckBackups(env);
	const [backup] = await db.select().from(backups).where(eq(backups.id, id)).limit(1);
	if (!backup) return false;
	if (backup.status === "queued" || backup.status === "running") {
		throw new Error("A backup in progress cannot be deleted");
	}
	if (backup.r2Key) await env.BUCKET.delete(backup.r2Key);
	await db.delete(backups).where(eq(backups.id, id));
	return true;
}

/** Deletes the oldest completed local backup rows beyond `maxBackups`. */
export async function pruneLocalBackupsToLimit(env: AppEnv, maxBackups: number): Promise<number> {
	if (!Number.isInteger(maxBackups) || maxBackups < 1) return 0;
	const db = getDb(env);
	const completed = await db
		.select()
		.from(backups)
		.where(eq(backups.status, "completed"))
		.orderBy(desc(backups.createdAt));
	const excess = completed.slice(maxBackups);
	for (const backup of excess) {
		if (backup.r2Key) await env.BUCKET.delete(backup.r2Key);
		await db.delete(backups).where(eq(backups.id, backup.id));
	}
	return excess.length;
}

// Re-export so callers that only import service can enumerate Drive targets.
export { backupDriveTargets };
