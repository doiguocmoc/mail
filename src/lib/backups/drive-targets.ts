import { and, asc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { backupDriveTargets } from "@/db/schema";
import { newId } from "@/lib/ids";
import {
	GoogleDriveError,
	deleteDriveFile,
	isDomainBackupFile,
	isLbkmailBackupFile,
	listDriveFiles,
	openDriveCredentials,
	refreshGoogleAccessToken,
	resolveDriveBackupFolder,
	sealDriveCredentials,
	testDriveFolderAccess,
	uploadDriveFile,
	type GoogleOAuthCredentials,
} from "./google-drive";

export type PublicBackupDriveTarget = {
	id: string;
	domainId: string | null;
	name: string;
	accountEmail: string | null;
	folderId: string;
	subfolder: string | null;
	enabled: boolean;
	lastStatus: "ok" | "error" | null;
	lastError: string | null;
	lastSyncedAt: string | null;
	createdAt: string;
	updatedAt: string;
};

type DriveTargetRow = typeof backupDriveTargets.$inferSelect;

function credentialsContext(targetId: string): string {
	return `backup-drive:${targetId}`;
}

function toPublic(row: DriveTargetRow): PublicBackupDriveTarget {
	return {
		id: row.id,
		domainId: row.domainId ?? null,
		name: row.name,
		accountEmail: row.accountEmail,
		folderId: row.folderId,
		subfolder: row.subfolder,
		enabled: row.enabled,
		lastStatus: row.lastStatus,
		lastError: row.lastError,
		lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

/** Normalises a Drive subfolder name; blank means no subfolder. */
export function normalizeDriveSubfolder(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const cleaned = value.replace(/[\\/]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
	return cleaned || null;
}

export function normalizeDriveTargetName(value: unknown, fallback: string): string {
	const cleaned = typeof value === "string" ? value.trim().slice(0, 120) : "";
	return cleaned || fallback;
}

/** Lists global (system-wide) Google Drive backup targets only. */
export async function listBackupDriveTargets(env: AppEnv): Promise<PublicBackupDriveTarget[]> {
	const rows = await getDb(env)
		.select()
		.from(backupDriveTargets)
		.where(isNull(backupDriveTargets.domainId))
		.orderBy(asc(backupDriveTargets.createdAt));
	return rows.map(toPublic);
}

/** Lists Google Drive backup targets belonging to one specific domain. */
export async function listDomainBackupDriveTargets(env: AppEnv, domainId: string): Promise<PublicBackupDriveTarget[]> {
	const rows = await getDb(env)
		.select()
		.from(backupDriveTargets)
		.where(eq(backupDriveTargets.domainId, domainId))
		.orderBy(asc(backupDriveTargets.createdAt));
	return rows.map(toPublic);
}

/** Returns public metadata for a single Drive target (used for ownership checks). */
export async function getBackupDriveTargetById(env: AppEnv, id: string): Promise<PublicBackupDriveTarget | null> {
	const [row] = await getDb(env)
		.select()
		.from(backupDriveTargets)
		.where(eq(backupDriveTargets.id, id))
		.limit(1);
	return row ? toPublic(row) : null;
}

export async function createBackupDriveTarget(
	env: AppEnv,
	input: {
		domainId?: string | null;
		name: string;
		accountEmail: string | null;
		folderId: string;
		subfolder: string | null;
		credentials: GoogleOAuthCredentials;
	},
): Promise<PublicBackupDriveTarget> {
	const id = newId("bdt");
	const now = new Date();
	const credentials = await sealDriveCredentials(env, input.credentials, credentialsContext(id));
	const row: DriveTargetRow = {
		id,
		domainId: input.domainId ?? null,
		name: input.name,
		authType: "oauth",
		accountEmail: input.accountEmail,
		folderId: input.folderId || "root",
		subfolder: input.subfolder,
		credentials,
		enabled: true,
		lastStatus: null,
		lastError: null,
		lastSyncedAt: null,
		createdAt: now,
		updatedAt: now,
	};
	await getDb(env).insert(backupDriveTargets).values(row);
	return toPublic(row);
}

export async function updateBackupDriveTarget(
	env: AppEnv,
	id: string,
	patch: {
		name?: string;
		folderId?: string;
		subfolder?: string | null;
		enabled?: boolean;
	},
): Promise<PublicBackupDriveTarget | null> {
	const db = getDb(env);
	const [existing] = await db.select().from(backupDriveTargets).where(eq(backupDriveTargets.id, id)).limit(1);
	if (!existing) return null;
	const values: Partial<typeof backupDriveTargets.$inferInsert> = { updatedAt: new Date() };
	if (patch.name !== undefined) values.name = normalizeDriveTargetName(patch.name, existing.name);
	if (patch.folderId !== undefined) values.folderId = patch.folderId || "root";
	if (patch.subfolder !== undefined) values.subfolder = normalizeDriveSubfolder(patch.subfolder);
	if (patch.enabled !== undefined) values.enabled = patch.enabled;
	// Folder changes invalidate the cached health state.
	if (patch.folderId !== undefined || patch.subfolder !== undefined) {
		values.lastStatus = null;
		values.lastError = null;
	}
	await db.update(backupDriveTargets).set(values).where(eq(backupDriveTargets.id, id));
	const [updated] = await db.select().from(backupDriveTargets).where(eq(backupDriveTargets.id, id)).limit(1);
	return updated ? toPublic(updated) : null;
}

export async function deleteBackupDriveTarget(env: AppEnv, id: string): Promise<boolean> {
	const db = getDb(env);
	const [existing] = await db.select({ id: backupDriveTargets.id }).from(backupDriveTargets).where(eq(backupDriveTargets.id, id)).limit(1);
	if (!existing) return false;
	await db.delete(backupDriveTargets).where(eq(backupDriveTargets.id, id));
	return true;
}

/** Returns a valid access token for a target, persisting a refreshed token when one is obtained. */
async function tokenForTarget(env: AppEnv, row: DriveTargetRow): Promise<string> {
	const context = credentialsContext(row.id);
	const current = await openDriveCredentials(env, row.credentials, context);
	if (current.accessToken && current.accessTokenExpiresAt && current.accessTokenExpiresAt > Date.now() + 30_000) {
		return current.accessToken;
	}
	const refreshed = await refreshGoogleAccessToken(current);
	const token = refreshed.accessToken as string;
	const sealed = await sealDriveCredentials(env, refreshed, context);
	if (sealed !== row.credentials) {
		await getDb(env)
			.update(backupDriveTargets)
			.set({ credentials: sealed, updatedAt: new Date() })
			.where(eq(backupDriveTargets.id, row.id));
	}
	return token;
}

async function markTargetStatus(
	env: AppEnv,
	id: string,
	status: "ok" | "error",
	error: string | null,
	options: { syncedAt?: Date } = {},
): Promise<void> {
	const values: Partial<typeof backupDriveTargets.$inferInsert> = {
		lastStatus: status,
		lastError: error,
		updatedAt: new Date(),
	};
	if (options.syncedAt) values.lastSyncedAt = options.syncedAt;
	await getDb(env).update(backupDriveTargets).set(values).where(eq(backupDriveTargets.id, id));
}

/** Checks the stored credentials and folder access for one Drive, recording the result. */
export async function testBackupDriveTarget(
	env: AppEnv,
	id: string,
	options: { persist?: boolean } = {},
): Promise<{ target: PublicBackupDriveTarget; folderName: string | null }> {
	const db = getDb(env);
	const [row] = await db.select().from(backupDriveTargets).where(eq(backupDriveTargets.id, id)).limit(1);
	if (!row) throw new GoogleDriveError("Google Drive connection not found", 404);
	try {
		const token = await tokenForTarget(env, row);
		const folder = await testDriveFolderAccess(token, row.folderId);
		if (options.persist !== false) await markTargetStatus(env, id, "ok", null);
		const [updated] = await db.select().from(backupDriveTargets).where(eq(backupDriveTargets.id, id)).limit(1);
		return { target: toPublic(updated ?? row), folderName: folder.name };
	} catch (error) {
		const message = error instanceof Error ? error.message : "Google Drive connection failed";
		if (options.persist !== false) await markTargetStatus(env, id, "error", message).catch(() => undefined);
		throw error;
	}
}

/** Verifies that an existing target can access a candidate Drive folder without mutating its status. */
export async function verifyDriveTargetFolder(env: AppEnv, id: string, folderId: string): Promise<{ id: string; name: string | null }> {
	const db = getDb(env);
	const [row] = await db.select().from(backupDriveTargets).where(eq(backupDriveTargets.id, id)).limit(1);
	if (!row) throw new GoogleDriveError("Google Drive connection not found", 404);
	const token = await tokenForTarget(env, row);
	return testDriveFolderAccess(token, folderId);
}

/** Deletes the oldest LBK Mail backup files in a folder beyond `maxBackups`. Returns how many were deleted. */
export async function pruneDriveBackups(token: string, folderId: string, maxBackups: number): Promise<number> {
	if (!Number.isInteger(maxBackups) || maxBackups < 1) return 0;
	const files = (await listDriveFiles(token, folderId)).filter(isLbkmailBackupFile);
	if (files.length <= maxBackups) return 0;
	const sorted = [...files].sort((a, b) => {
		const timeA = a.createdTime ? Date.parse(a.createdTime) : Number.NaN;
		const timeB = b.createdTime ? Date.parse(b.createdTime) : Number.NaN;
		if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) return timeB - timeA;
		return (b.name ?? "").localeCompare(a.name ?? "");
	});
	const excess = sorted.slice(maxBackups);
	let deleted = 0;
	for (const file of excess) {
		try {
			await deleteDriveFile(token, file.id);
			deleted += 1;
		} catch (error) {
			console.warn("Could not delete old Google Drive backup", file.id, error);
		}
	}
	return deleted;
}

export type DriveUploadSummary = {
	attempted: number;
	succeeded: number;
	failed: number;
	errors: string[];
};

export async function countEnabledBackupDriveTargets(env: AppEnv): Promise<number> {
	const rows = await getDb(env)
		.select({ id: backupDriveTargets.id })
		.from(backupDriveTargets)
		.where(and(isNull(backupDriveTargets.domainId), eq(backupDriveTargets.enabled, true)));
	return rows.length;
}

export async function countEnabledDomainDriveTargets(env: AppEnv, domainId: string): Promise<number> {
	const rows = await getDb(env)
		.select({ id: backupDriveTargets.id })
		.from(backupDriveTargets)
		.where(and(eq(backupDriveTargets.domainId, domainId), eq(backupDriveTargets.enabled, true)));
	return rows.length;
}

/** Uploads one finished global backup to every enabled global Google Drive and applies the per-Drive backup limit. */
export async function uploadBackupToDriveTargets(
	env: AppEnv,
	input: {
		backupId: string;
		filename: string;
		maxBackups: number | null;
		loadBytes: () => Promise<Uint8Array>;
	},
): Promise<DriveUploadSummary> {
	const rows = await getDb(env)
		.select()
		.from(backupDriveTargets)
		.where(and(isNull(backupDriveTargets.domainId), eq(backupDriveTargets.enabled, true)));
	const summary: DriveUploadSummary = { attempted: rows.length, succeeded: 0, failed: 0, errors: [] };
	if (!rows.length) return summary;
	let bytes: Uint8Array | null = null;
	for (const row of rows) {
		try {
			bytes ??= await input.loadBytes();
			const token = await tokenForTarget(env, row);
			const folderId = await resolveDriveBackupFolder(token, row.folderId, row.subfolder);
			await uploadDriveFile(token, folderId, input.filename, bytes, {
				mimeType: "application/json",
				appProperties: { backupSource: "lbkmail", backupId: input.backupId },
			});
			if (input.maxBackups !== null) await pruneDriveBackups(token, folderId, input.maxBackups);
			await markTargetStatus(env, row.id, "ok", null, { syncedAt: new Date() });
			summary.succeeded += 1;
		} catch (error) {
			const message = error instanceof Error ? error.message : "Google Drive upload failed";
			await markTargetStatus(env, row.id, "error", message).catch(() => undefined);
			summary.failed += 1;
			summary.errors.push(`${row.name}: ${message}`);
		}
	}
	return summary;
}

/** Applies the max-backups limit to every enabled global Drive without uploading (used when no new backup was made). */
export async function pruneAllDriveTargets(env: AppEnv, maxBackups: number | null): Promise<void> {
	if (maxBackups === null) return;
	const rows = await getDb(env)
		.select()
		.from(backupDriveTargets)
		.where(and(isNull(backupDriveTargets.domainId), eq(backupDriveTargets.enabled, true)));
	for (const row of rows) {
		try {
			const token = await tokenForTarget(env, row);
			const folderId = await resolveDriveBackupFolder(token, row.folderId, row.subfolder);
			await pruneDriveBackups(token, folderId, maxBackups);
		} catch (error) {
			const message = error instanceof Error ? error.message : "Google Drive cleanup failed";
			console.warn("Google Drive cleanup failed for target", row.id, message);
		}
	}
}

/** Deletes the oldest backup files belonging to a single domain beyond `maxBackups`. */
export async function pruneDomainDriveBackups(
	token: string,
	folderId: string,
	domainId: string,
	hostname: string,
	maxBackups: number,
): Promise<number> {
	if (!Number.isInteger(maxBackups) || maxBackups < 1) return 0;
	const files = (await listDriveFiles(token, folderId)).filter((file) => isDomainBackupFile(file, domainId, hostname));
	if (files.length <= maxBackups) return 0;
	const sorted = [...files].sort((a, b) => {
		const timeA = a.createdTime ? Date.parse(a.createdTime) : Number.NaN;
		const timeB = b.createdTime ? Date.parse(b.createdTime) : Number.NaN;
		if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) return timeB - timeA;
		return (b.name ?? "").localeCompare(a.name ?? "");
	});
	const excess = sorted.slice(maxBackups);
	let deleted = 0;
	for (const file of excess) {
		try {
			await deleteDriveFile(token, file.id);
			deleted += 1;
		} catch (error) {
			console.warn("Could not delete old domain Google Drive backup", domainId, file.id, error);
		}
	}
	return deleted;
}

/** Uploads one domain backup to every enabled Drive target assigned to that domain. */
export async function uploadDomainBackupToDriveTargets(
	env: AppEnv,
	input: {
		domainId: string;
		hostname: string;
		filename: string;
		maxBackups: number | null;
		bytes: Uint8Array;
	},
): Promise<DriveUploadSummary> {
	const rows = await getDb(env)
		.select()
		.from(backupDriveTargets)
		.where(and(eq(backupDriveTargets.domainId, input.domainId), eq(backupDriveTargets.enabled, true)));
	const summary: DriveUploadSummary = { attempted: rows.length, succeeded: 0, failed: 0, errors: [] };
	if (!rows.length) return summary;
	for (const row of rows) {
		try {
			const token = await tokenForTarget(env, row);
			const folderId = await resolveDriveBackupFolder(token, row.folderId, row.subfolder);
			await uploadDriveFile(token, folderId, input.filename, input.bytes, {
				mimeType: "application/json",
				appProperties: { backupSource: "lbkmail-domain", domainId: input.domainId },
			});
			if (input.maxBackups !== null) {
				await pruneDomainDriveBackups(token, folderId, input.domainId, input.hostname, input.maxBackups);
			}
			await markTargetStatus(env, row.id, "ok", null, { syncedAt: new Date() });
			summary.succeeded += 1;
		} catch (error) {
			const message = error instanceof Error ? error.message : "Google Drive upload failed";
			await markTargetStatus(env, row.id, "error", message).catch(() => undefined);
			summary.failed += 1;
			summary.errors.push(`${row.name}: ${message}`);
		}
	}
	return summary;
}

/** Applies `maxBackups` to every enabled Drive target of a single domain without uploading. */
export async function pruneAllDomainDriveTargets(
	env: AppEnv,
	domainId: string,
	hostname: string,
	maxBackups: number | null,
): Promise<void> {
	if (maxBackups === null) return;
	const rows = await getDb(env)
		.select()
		.from(backupDriveTargets)
		.where(and(eq(backupDriveTargets.domainId, domainId), eq(backupDriveTargets.enabled, true)));
	for (const row of rows) {
		try {
			const token = await tokenForTarget(env, row);
			const folderId = await resolveDriveBackupFolder(token, row.folderId, row.subfolder);
			await pruneDomainDriveBackups(token, folderId, domainId, hostname, maxBackups);
		} catch (error) {
			const message = error instanceof Error ? error.message : "Google Drive cleanup failed";
			console.warn("Domain Google Drive cleanup failed for target", domainId, row.id, message);
		}
	}
}
