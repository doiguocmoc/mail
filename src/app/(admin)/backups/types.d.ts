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

export type DomainBackupSettings = {
	domainId: string;
	enabled: boolean;
	scheduleType: BackupScheduleType;
	scheduleValue: number | null;
	maxBackups: number | null;
	lastStatus: BackupStatus | null;
	lastError: string | null;
	lastBackupAt: string | null;
	lastFilename: string | null;
	lastSize: number | null;
	updatedAt: string | null;
};

export type DomainBackupOAuth = {
	mode: "domain" | "system" | "none";
	clientId: string;
	hasClientSecret: boolean;
	systemConfigured: boolean;
	configured: boolean;
	decryptError: string | null;
};

export type DomainBackupSummary = {
	domain: { id: string; hostname: string };
	settings: DomainBackupSettings;
	driveTargets: BackupDriveTarget[];
	googleOAuth: DomainBackupOAuth;
};

export type DomainBackupsResponse = {
	domains: DomainBackupSummary[];
	redirectUri: string;
	encryptionAvailable: boolean;
};
