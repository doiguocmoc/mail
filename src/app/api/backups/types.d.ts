import type { BackupScheduleType, BackupStorageTarget, BackupTableGroupId } from "@/lib/backups/types";

export type BackupSettingsInput = {
	enabled: boolean;
	scheduleType: BackupScheduleType;
	scheduleValue: number | null;
	retentionEnabled: boolean;
	retentionDays: number;
	maxBackups: number | null;
	storageTarget: BackupStorageTarget;
	excludedTableGroups: BackupTableGroupId[];
};
