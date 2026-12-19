import { and, eq, inArray, lt } from "drizzle-orm";
import { getDb } from "@/db";
import { backups } from "@/db/schema";
import { writeDatabaseBackup } from "./export";
import { countEnabledBackupDriveTargets, uploadBackupToDriveTargets } from "./drive-targets";
import {
	createScheduledBackupIfDue,
	failStuckBackups,
	getBackupSettings,
	pruneLocalBackupsToLimit,
} from "./service";
import { BACKUP_PREFIX, createBackupFilename } from "./utils";

export async function runDatabaseBackup(env: AppEnv, backupId: string): Promise<void> {
	const db = getDb(env);
	try {
		await db
			.update(backups)
			.set({ status: "running", startedAt: new Date() })
			.where(eq(backups.id, backupId));

		const settings = await getBackupSettings(env);
		const storageTarget = settings?.storageTarget ?? "vps";
		const filename = createBackupFilename(new Date());
		const r2Key = `${BACKUP_PREFIX}/${backupId}/${filename}`;

		if (storageTarget === "google_drive") {
			const enabledCount = await countEnabledBackupDriveTargets(env);
			if (enabledCount === 0) {
				throw new Error("No Google Drive connection is enabled. Connect and enable a Google Drive before running a backup.");
			}

			const size = await writeDatabaseBackup(env.DB, env.BUCKET, r2Key, settings?.excludedTableGroups ?? [], { customMetadata: { backupId } });
			try {
				const uploadResult = await uploadBackupToDriveTargets(env, {
					backupId,
					filename,
					maxBackups: settings?.maxBackups ?? null,
					loadBytes: async () => {
						const object = await env.BUCKET.get(r2Key);
						if (!object) throw new Error("The backup file could not be read for Google Drive upload");
						return new Uint8Array(await object.arrayBuffer());
					},
				});
				if (uploadResult.succeeded === 0) {
					throw new Error(uploadResult.errors[0] || "Google Drive upload failed");
				}
			} finally {
				await env.BUCKET.delete(r2Key).catch(() => undefined);
			}

			await db
				.update(backups)
				.set({
					status: "completed",
					filename,
					r2Key: null,
					size,
					completedAt: new Date(),
					error: null,
				})
				.where(eq(backups.id, backupId));
		} else {
			const size = await writeDatabaseBackup(env.DB, env.BUCKET, r2Key, settings?.excludedTableGroups ?? [], { customMetadata: { backupId } });

			await db
				.update(backups)
				.set({
					status: "completed",
					filename,
					r2Key,
					size,
					completedAt: new Date(),
					error: null,
				})
				.where(eq(backups.id, backupId));
		}

		await deleteExpiredBackups(env);
	} catch (error) {
		const message = error instanceof Error ? error.message : "Backup failed";
		await db
			.update(backups)
			.set({ status: "failed", error: message, completedAt: new Date() })
			.where(eq(backups.id, backupId));
		throw error;
	}
}

export async function runScheduledDatabaseBackup(env: AppEnv, now: Date): Promise<void> {
	await failStuckBackups(env, now);
	const backupId = await createScheduledBackupIfDue(env, now);
	if (backupId) {
		await runDatabaseBackup(env, backupId);
		return;
	}
	await deleteExpiredBackups(env);
}

export async function deleteExpiredBackups(env: AppEnv): Promise<number> {
	const settings = await getBackupSettings(env);
	const storageTarget = settings?.storageTarget ?? "vps";
	let removed = 0;
	if (settings?.retentionEnabled) {
		const cutoff = new Date(Date.now() - settings.retentionDays * 86_400_000);
		const db = getDb(env);
		const expired = await db
			.select()
			.from(backups)
			.where(
				and(
					lt(backups.createdAt, cutoff),
					inArray(backups.status, ["completed", "failed"]),
				),
			);
		for (const backup of expired) {
			if (backup.r2Key) await env.BUCKET.delete(backup.r2Key);
			await db.delete(backups).where(eq(backups.id, backup.id));
		}
		removed += expired.length;
	}
	if (storageTarget === "vps" && settings?.maxBackups !== null && settings?.maxBackups !== undefined) {
		removed += await pruneLocalBackupsToLimit(env, settings.maxBackups);
	}
	return removed;
}
