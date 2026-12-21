import type { PlanLimitsGb, StoragePlan } from "@/lib/plans";

export type Domain = {
	id: string;
	hostname: string;
	status?: string;
	storagePlan?: StoragePlan;
	mailboxCount?: number;
	maxMailboxes?: number | null;
};

export type Account = {
	id: string;
	email: string;
	name: string;
	resetEmail: string | null;
	role: "admin" | "user";
	isPrimaryAdmin?: boolean;
	disabled?: boolean;
	hasAvatar?: boolean;
	canManageMailboxes?: boolean;
	canManageDomains?: boolean;
	canManageUsers?: boolean;
	calendarEnabled?: boolean;
	driveEnabled?: boolean;
	storagePlan?: StoragePlan;
	storageLimitGb?: number | null;
	createdAt: string;
	lastSignInAt?: string | null;
	deletedAt?: string | null;
	mailboxId?: string | null;
	localPart?: string | null;
	hostname?: string | null;
};

export type AccountResponse = {
	accounts?: Account[];
	account?: Account;
	planLimitsGb?: PlanLimitsGb;
	error?: string;
};
