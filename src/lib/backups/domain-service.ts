import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { domainBackupSettings, domains } from "@/db/schema";
import {
	countEnabledDomainDriveTargets,
	listDomainBackupDriveTargets,
	uploadDomainBackupToDriveTargets,
	type PublicBackupDriveTarget,
} from "./drive-targets";
import { createDomainBackupFilename, exportDomainBackupBytes } from "./domain-export";
import { openGoogleText, sealGoogleText } from "./google-drive";
import { getBackupGoogleClient } from "./service";
import type { BackupScheduleType } from "./types";
import { getUtcDayBounds, isBackupDue } from "./utils";

const SCHEDULE_TYPES = new Set<string>(["daily", "weekly", "monthly"]);

export type DomainBackupSettingsView = {
	domainId: string;
	enabled: boolean;
	scheduleType: BackupScheduleType;
	scheduleValue: number | null;
	maxBackups: number | null;
	lastStatus: "queued" | "running" | "completed" | "failed" | null;
	lastError: string | null;
	lastBackupAt: string | null;
	lastFilename: string | null;
	lastSize: number | null;
	updatedAt: string | null;
};

export type DomainBackupOAuthInfo = {
	mode: "domain" | "system" | "none";
	clientId: string;
	hasClientSecret: boolean;
	systemConfigured: boolean;
	configured: boolean;
	decryptError: string | null;
};

export type DomainBackupSummary = {
	domain: { id: string; hostname: string };
	settings: DomainBackupSettingsView;
	driveTargets: PublicBackupDriveTarget[];
	googleOAuth: DomainBackupOAuthInfo;
};

function secretContext(domainId: string): string {
	return `backup-google-client:domain:${domainId}`;
}

export function defaultDomainBackupSettings(domainId: string): DomainBackupSettingsView {
	return {
		domainId,
		enabled: false,
		scheduleType: "daily",
		scheduleValue: null,
		maxBackups: 7,
		lastStatus: null,
		lastError: null,
		lastBackupAt: null,
		lastFilename: null,
		lastSize: null,
		updatedAt: null,
	};
}

function toSettingsView(domainId: string, row?: typeof domainBackupSettings.$inferSelect): DomainBackupSettingsView {
	if (!row) return defaultDomainBackupSettings(domainId);
	return {
		domainId,
		enabled: row.enabled,
		scheduleType: (SCHEDULE_TYPES.has(row.scheduleType) ? row.scheduleType : "daily") as BackupScheduleType,
		scheduleValue: row.scheduleValue ?? null,
		maxBackups: row.maxBackups ?? null,
		lastStatus: row.lastStatus ?? null,
		lastError: row.lastError ?? null,
		lastBackupAt: row.lastBackupAt ? row.lastBackupAt.toISOString() : null,
		lastFilename: row.lastFilename ?? null,
		lastSize: row.lastSize ?? null,
		updatedAt: row.updatedAt.toISOString(),
	};
}

export async function getDomainBackupSettingsRow(env: AppEnv, domainId: string) {
	const [row] = await getDb(env)
		.select()
		.from(domainBackupSettings)
		.where(eq(domainBackupSettings.domainId, domainId))
		.limit(1);
	return row ?? undefined;
}

export async function getDomainBackupSettings(env: AppEnv, domainId: string): Promise<DomainBackupSettingsView> {
	return toSettingsView(domainId, await getDomainBackupSettingsRow(env, domainId));
}

export type DomainBackupSettingsInput = {
	enabled: boolean;
	scheduleType: BackupScheduleType;
	scheduleValue: number | null;
	maxBackups: number | null;
};

export function parseDomainBackupSettingsInput(value: unknown): DomainBackupSettingsInput | null {
	if (!value || typeof value !== "object") return null;
	const input = value as Record<string, unknown>;
	if (typeof input.enabled !== "boolean") return null;
	if (typeof input.scheduleType !== "string" || !SCHEDULE_TYPES.has(input.scheduleType)) return null;

	let maxBackups: number | null = null;
	if (input.maxBackups !== undefined && input.maxBackups !== null && input.maxBackups !== "") {
		maxBackups = Number(input.maxBackups);
		if (!Number.isInteger(maxBackups) || maxBackups < 1 || maxBackups > 3650) return null;
	}

	let scheduleValue: number | null = null;
	if (input.scheduleType === "weekly") {
		scheduleValue = Number(input.scheduleValue);
		if (!Number.isInteger(scheduleValue) || scheduleValue < 0 || scheduleValue > 6) return null;
	}
	if (input.scheduleType === "monthly") {
		scheduleValue = Number(input.scheduleValue);
		if (!Number.isInteger(scheduleValue) || scheduleValue < 1 || scheduleValue > 28) return null;
	}

	return {
		enabled: input.enabled,
		scheduleType: input.scheduleType as BackupScheduleType,
		scheduleValue,
		maxBackups,
	};
}

export async function updateDomainBackupSettings(
	env: AppEnv,
	domainId: string,
	input: DomainBackupSettingsInput,
): Promise<DomainBackupSettingsView> {
	const db = getDb(env);
	const now = new Date();
	const existing = await getDomainBackupSettingsRow(env, domainId);
	if (!existing) {
		await db.insert(domainBackupSettings).values({
			domainId,
			enabled: input.enabled,
			scheduleType: input.scheduleType,
			scheduleValue: input.scheduleValue,
			maxBackups: input.maxBackups,
			updatedAt: now,
		});
	} else {
		await db
			.update(domainBackupSettings)
			.set({
				enabled: input.enabled,
				scheduleType: input.scheduleType,
				scheduleValue: input.scheduleValue,
				maxBackups: input.maxBackups,
				updatedAt: now,
			})
			.where(eq(domainBackupSettings.domainId, domainId));
	}
	return getDomainBackupSettings(env, domainId);
}

/** Saves (or clears) a domain's own Google OAuth client. Clearing falls back to the system OAuth client. */
export async function updateDomainBackupGoogleClient(
	env: AppEnv,
	domainId: string,
	input: { clientId: string | null; clientSecret: string | null },
): Promise<void> {
	const db = getDb(env);
	const now = new Date();
	const sealedSecret = input.clientSecret ? await sealGoogleText(env, input.clientSecret, secretContext(domainId)) : null;
	const existing = await getDomainBackupSettingsRow(env, domainId);
	if (!existing) {
		await db.insert(domainBackupSettings).values({
			domainId,
			enabled: false,
			scheduleType: "daily",
			scheduleValue: null,
			maxBackups: 7,
			googleClientId: input.clientId || null,
			googleClientSecret: sealedSecret,
			updatedAt: now,
		});
		return;
	}
	await db
		.update(domainBackupSettings)
		.set({
			googleClientId: input.clientId || null,
			googleClientSecret: sealedSecret,
			updatedAt: now,
		})
		.where(eq(domainBackupSettings.domainId, domainId));
}

/** Returns the decrypted per-domain Google OAuth client, or null if not set. */
export async function getOwnDomainGoogleClient(
	env: AppEnv,
	domainId: string,
): Promise<{ clientId: string; clientSecret: string } | null> {
	const row = await getDomainBackupSettingsRow(env, domainId);
	const clientId = row?.googleClientId?.trim() || "";
	const storedSecret = row?.googleClientSecret?.trim() || "";
	if (!clientId || !storedSecret) return null;
	const clientSecret = await openGoogleText(env, storedSecret, secretContext(domainId));
	return { clientId, clientSecret };
}

/** Returns the OAuth client to use for a domain: its own override first, otherwise the system OAuth client. */
export async function getEffectiveDomainGoogleClient(
	env: AppEnv,
	domainId: string,
): Promise<{ clientId: string; clientSecret: string; mode: "domain" | "system" } | null> {
	const own = await getOwnDomainGoogleClient(env, domainId);
	if (own) return { ...own, mode: "domain" };
	const system = await getBackupGoogleClient(env);
	if (system) return { clientId: system.clientId, clientSecret: system.clientSecret, mode: "system" };
	return null;
}

export async function getDomainOAuthInfo(env: AppEnv, domainId: string): Promise<DomainBackupOAuthInfo> {
	const row = await getDomainBackupSettingsRow(env, domainId);
	const ownClientId = row?.googleClientId?.trim() || "";
	const hasOwnSecret = Boolean(row?.googleClientSecret?.trim());
	let systemConfigured = false;
	try {
		systemConfigured = Boolean(await getBackupGoogleClient(env));
	} catch {
		systemConfigured = false;
	}

	if (ownClientId && hasOwnSecret) {
		try {
			await getOwnDomainGoogleClient(env, domainId);
			return {
				mode: "domain",
				clientId: ownClientId,
				hasClientSecret: true,
				systemConfigured,
				configured: true,
				decryptError: null,
			};
		} catch (error) {
			return {
				mode: "domain",
				clientId: ownClientId,
				hasClientSecret: true,
				systemConfigured,
				configured: false,
				decryptError: error instanceof Error ? error.message : "The saved Google secret cannot be decrypted.",
			};
		}
	}

	return {
		mode: systemConfigured ? "system" : "none",
		clientId: ownClientId,
		hasClientSecret: hasOwnSecret,
		systemConfigured,
		configured: systemConfigured,
		decryptError: null,
	};
}

export async function getDomainBackupSummary(env: AppEnv, domain: { id: string; hostname: string }): Promise<DomainBackupSummary> {
	const [settings, driveTargets, googleOAuth] = await Promise.all([
		getDomainBackupSettings(env, domain.id),
		listDomainBackupDriveTargets(env, domain.id),
		getDomainOAuthInfo(env, domain.id),
	]);
	return { domain, settings, driveTargets, googleOAuth };
}

async function setDomainBackupRunState(
	env: AppEnv,
	domainId: string,
	patch: {
		lastStatus: "running" | "completed" | "failed";
		lastError?: string | null;
		lastBackupAt?: Date;
		lastFilename?: string;
		lastSize?: number;
	},
) {
	const db = getDb(env);
	const now = new Date();
	const existing = await getDomainBackupSettingsRow(env, domainId);
	if (!existing) {
		await db.insert(domainBackupSettings).values({
			domainId,
			enabled: false,
			scheduleType: "daily",
			scheduleValue: null,
			maxBackups: 7,
			lastStatus: patch.lastStatus,
			lastError: patch.lastError ?? null,
			lastBackupAt: patch.lastBackupAt ?? null,
			lastFilename: patch.lastFilename ?? null,
			lastSize: patch.lastSize ?? null,
			updatedAt: now,
		});
		return;
	}
	await db
		.update(domainBackupSettings)
		.set({
			lastStatus: patch.lastStatus,
			...(patch.lastError !== undefined ? { lastError: patch.lastError } : {}),
			...(patch.lastBackupAt !== undefined ? { lastBackupAt: patch.lastBackupAt } : {}),
			...(patch.lastFilename !== undefined ? { lastFilename: patch.lastFilename } : {}),
			...(patch.lastSize !== undefined ? { lastSize: patch.lastSize } : {}),
			updatedAt: now,
		})
		.where(eq(domainBackupSettings.domainId, domainId));
}

/** Runs an immediate Google Drive backup for a single domain. */
export async function runDomainBackup(env: AppEnv, domainId: string): Promise<{ filename: string; size: number; uploaded: number }> {
	const enabledCount = await countEnabledDomainDriveTargets(env, domainId);
	if (enabledCount === 0) {
		throw new Error("No Google Drive connection is enabled for this domain.");
	}
	await setDomainBackupRunState(env, domainId, { lastStatus: "running", lastError: null });
	try {
		const row = await getDomainBackupSettingsRow(env, domainId);
		const { hostname, bytes } = await exportDomainBackupBytes(env, domainId);
		const filename = createDomainBackupFilename(hostname, new Date());
		const summary = await uploadDomainBackupToDriveTargets(env, {
			domainId,
			hostname,
			filename,
			maxBackups: row?.maxBackups ?? null,
			bytes,
		});
		if (summary.succeeded === 0) {
			throw new Error(summary.errors[0] || "Google Drive upload failed");
		}
		await setDomainBackupRunState(env, domainId, {
			lastStatus: "completed",
			lastError: null,
			lastBackupAt: new Date(),
			lastFilename: filename,
			lastSize: bytes.byteLength,
		});
		return { filename, size: bytes.byteLength, uploaded: summary.succeeded };
	} catch (error) {
		const message = error instanceof Error ? error.message : "Domain backup failed";
		await setDomainBackupRunState(env, domainId, { lastStatus: "failed", lastError: message });
		throw error;
	}
}

/** Runs all enabled per-domain Google Drive backups that are due at `now` (isolated per domain). */
export async function runScheduledDomainBackups(env: AppEnv, now: Date): Promise<void> {
	const db = getDb(env);
	const rows = await db
		.select()
		.from(domainBackupSettings)
		.where(eq(domainBackupSettings.enabled, true));
	if (!rows.length) return;
	const { start, end } = getUtcDayBounds(now);
	for (const row of rows) {
		try {
			if (!isBackupDue(row.scheduleType as BackupScheduleType, row.scheduleValue, now)) continue;
			if (
				row.lastStatus === "completed" &&
				row.lastBackupAt &&
				row.lastBackupAt.getTime() >= start &&
				row.lastBackupAt.getTime() < end
			) {
				continue;
			}
			const [domain] = await db.select({ id: domains.id }).from(domains).where(eq(domains.id, row.domainId)).limit(1);
			if (!domain) continue;
			const enabledCount = await countEnabledDomainDriveTargets(env, row.domainId);
			if (enabledCount === 0) continue;
			await runDomainBackup(env, row.domainId);
		} catch (error) {
			console.error("Scheduled domain backup failed", row.domainId, error);
		}
	}
}
