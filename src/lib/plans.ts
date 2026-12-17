export const STORAGE_PLANS = ["standard", "pro", "max"] as const;
export type StoragePlan = (typeof STORAGE_PLANS)[number];

export const DEFAULT_STORAGE_PLAN: StoragePlan = "standard";

export const STORAGE_PLAN_ORDER: Record<StoragePlan, number> = {
	standard: 0,
	pro: 1,
	max: 2,
};

export const STORAGE_PLAN_GB: Record<StoragePlan, number> = {
	standard: 2,
	pro: 5,
	max: 10,
};

export const PLAN_GIB = 1024 ** 3;

export const STORAGE_PLAN_BYTES: Record<StoragePlan, number> = {
	standard: 2 * PLAN_GIB,
	pro: 5 * PLAN_GIB,
	max: 10 * PLAN_GIB,
};

export type PlanLimitsBytes = Record<StoragePlan, number>;
export type PlanLimitsGb = Record<StoragePlan, number>;

export function bytesToGb(bytes: number): number {
	return Math.round((bytes / PLAN_GIB) * 100) / 100;
}

export function gbToBytes(gb: number): number {
	return Math.round(gb * PLAN_GIB);
}

export function resolvePlanLimitsBytes(
	overrides?: Partial<Record<StoragePlan, number | null | undefined>>,
): PlanLimitsBytes {
	return {
		standard: typeof overrides?.standard === "number" && overrides.standard > 0 ? Math.round(overrides.standard) : STORAGE_PLAN_BYTES.standard,
		pro: typeof overrides?.pro === "number" && overrides.pro > 0 ? Math.round(overrides.pro) : STORAGE_PLAN_BYTES.pro,
		max: typeof overrides?.max === "number" && overrides.max > 0 ? Math.round(overrides.max) : STORAGE_PLAN_BYTES.max,
	};
}

export function resolvePlanLimitsGb(limits: PlanLimitsBytes): PlanLimitsGb {
	return {
		standard: bytesToGb(limits.standard),
		pro: bytesToGb(limits.pro),
		max: bytesToGb(limits.max),
	};
}

export function isStoragePlan(value: unknown): value is StoragePlan {
	return typeof value === "string" && (STORAGE_PLANS as readonly string[]).includes(value);
}

export function normalizeStoragePlan(value: unknown): StoragePlan {
	return isStoragePlan(value) ? value : DEFAULT_STORAGE_PLAN;
}

export function planLimitBytes(plan: StoragePlan, limits?: PlanLimitsBytes): number {
	return (limits ?? STORAGE_PLAN_BYTES)[plan];
}

export function planExceedsLimit(plan: StoragePlan, maxPlan: StoragePlan): boolean {
	return STORAGE_PLAN_ORDER[plan] > STORAGE_PLAN_ORDER[maxPlan];
}

export function allowedPlansForDomain(domainPlan: StoragePlan, isPrimary: boolean): StoragePlan[] {
	if (isPrimary) return [...STORAGE_PLANS];
	return STORAGE_PLANS.filter((plan) => !planExceedsLimit(plan, domainPlan));
}

export function canActorSetAccountPlan(
	actorIsPrimary: boolean,
	targetPlan: StoragePlan,
	domainPlan: StoragePlan,
): boolean {
	return actorIsPrimary || !planExceedsLimit(targetPlan, domainPlan);
}

export function canActorSetStorageLimitBytes(
	actorIsPrimary: boolean,
	targetBytes: number,
	domainPlan: StoragePlan,
	limits?: PlanLimitsBytes,
): boolean {
	return actorIsPrimary || targetBytes <= planLimitBytes(domainPlan, limits);
}
