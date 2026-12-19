import type { BackupStorageTarget, BackupTableGroupId } from "@/lib/backups/types";

export type BackupScheduleType = "daily" | "weekly" | "monthly";
export type BackupStatus = "queued" | "running" | "completed" | "failed";

export type BackupSettings = {
	id: string;
	enabled: boolean;
	scheduleType: BackupScheduleType;
	scheduleValue: number | null;
	retentionEnabled: boolean;
	retentionDays: number;
	maxBackups: number | null;
	storageTarget: BackupStorageTarget;
	excludedTableGroups: BackupTableGroupId[];
	updatedAt: string;
};

export type BackupItem = {
	id: string;
	status: BackupStatus;
	trigger: "manual" | "scheduled";
	r2Key: string | null;
	filename: string | null;
	size: number | null;
	error: string | null;
	createdAt: string;
	startedAt: string | null;
	completedAt: string | null;
};

export type BackupDriveTarget = {
	id: string;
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

export type BackupGoogleOAuth = {
	clientId: string;
	hasClientSecret: boolean;
	redirectUri: string;
	encryptionAvailable: boolean;
	decryptError?: string | null;
};

export type BackupsResponse = {
	settings: BackupSettings | null;
	backups: BackupItem[];
	driveTargets: BackupDriveTarget[];
	googleOAuth: BackupGoogleOAuth;
	configuration: {
		configured: boolean;
		missing: string[];
	};
};
