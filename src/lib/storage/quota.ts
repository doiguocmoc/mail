import { and, eq, sql } from "drizzle-orm";
import type { getDb } from "@/db";
import {
	appSettings,
	davCalendarObjects,
	davCards,
	driveItems,
	messageAttachments,
	messages,
	users,
} from "@/db/schema";
import {
	normalizeStoragePlan,
	planLimitBytes,
	resolvePlanLimitsBytes,
	STORAGE_PLAN_BYTES,
	type PlanLimitsBytes,
	type StoragePlan,
} from "@/lib/plans";

type Db = ReturnType<typeof getDb>;

export type AccountStorageUsage = {
	total: number;
	drive: number;
	email: number;
	other: number;
};

export async function getConfiguredPlanLimits(db: Db): Promise<PlanLimitsBytes> {
	try {
		const [row] = await db
			.select({
				planStandardBytes: appSettings.planStandardBytes,
				planProBytes: appSettings.planProBytes,
				planMaxBytes: appSettings.planMaxBytes,
			})
			.from(appSettings)
			.where(eq(appSettings.id, "default"))
			.limit(1);
		return resolvePlanLimitsBytes({
			standard: row?.planStandardBytes,
			pro: row?.planProBytes,
			max: row?.planMaxBytes,
		});
	} catch {
		return { ...STORAGE_PLAN_BYTES };
	}
}

export async function getAccountStoragePlan(db: Db, userId: string): Promise<StoragePlan> {
	const [row] = await db
		.select({ storagePlan: users.storagePlan })
		.from(users)
		.where(eq(users.id, userId))
		.limit(1);
	return normalizeStoragePlan(row?.storagePlan);
}

export async function getAccountStorageLimit(db: Db, userId: string): Promise<number> {
	const [row] = await db
		.select({ storagePlan: users.storagePlan, storageLimitBytes: users.storageLimitBytes })
		.from(users)
		.where(eq(users.id, userId))
		.limit(1);
	if (row?.storageLimitBytes && row.storageLimitBytes > 0) {
		return Number(row.storageLimitBytes);
	}
	const limits = await getConfiguredPlanLimits(db);
	return planLimitBytes(normalizeStoragePlan(row?.storagePlan), limits);
}

export async function getAccountStorageUsed(db: Db, userId: string): Promise<AccountStorageUsage> {
	const [driveRes, attRes, bodyRes, davRes] = await Promise.all([
		db
			.select({ total: sql<number>`coalesce(sum(${driveItems.size}), 0)` })
			.from(driveItems)
			.where(eq(driveItems.ownerId, userId)),
		db
			.select({ total: sql<number>`coalesce(sum(${messageAttachments.size}), 0)` })
			.from(messageAttachments)
			.innerJoin(messages, eq(messageAttachments.messageId, messages.id))
			.where(
				and(
					eq(messages.userId, userId),
					sql`NOT EXISTS (SELECT 1 FROM drive_items WHERE drive_items.owner_id = ${messages.userId} AND drive_items.r2_key = ${messageAttachments.r2Key})`,
				),
			),
		db
			.select({
				total: sql<number>`coalesce(sum(length(coalesce(${messages.textBody}, '')) + length(coalesce(${messages.htmlBody}, '')) + length(coalesce(${messages.subject}, ''))), 0)`,
			})
			.from(messages)
			.where(eq(messages.userId, userId)),
		(async () => {
			try {
				const [calRow] = await db
					.select({ total: sql<number>`coalesce(sum(${davCalendarObjects.size}), 0)` })
					.from(davCalendarObjects)
					.where(eq(davCalendarObjects.userId, userId));
				const [cardRow] = await db
					.select({ total: sql<number>`coalesce(sum(${davCards.size}), 0)` })
					.from(davCards)
					.where(eq(davCards.userId, userId));
				return Number(calRow?.total ?? 0) + Number(cardRow?.total ?? 0);
			} catch {
				return 0;
			}
		})(),
	]);

	const drive = Number(driveRes[0]?.total ?? 0);
	const emailAttachments = Number(attRes[0]?.total ?? 0);
	const emailBodies = Number(bodyRes[0]?.total ?? 0);
	const email = emailAttachments + emailBodies;
	const other = Number(davRes ?? 0);

	return {
		total: drive + email + other,
		drive,
		email,
		other,
	};
}

export async function hasAccountStorageSpace(
	db: Db,
	userId: string,
	additionalBytes = 0,
): Promise<{ ok: boolean; used: number; limit: number; plan: StoragePlan }> {
	const [plan, limit, usage] = await Promise.all([
		getAccountStoragePlan(db, userId),
		getAccountStorageLimit(db, userId),
		getAccountStorageUsed(db, userId),
	]);
	return {
		ok: usage.total + Math.max(0, additionalBytes) <= limit,
		used: usage.total,
		limit,
		plan,
	};
}
