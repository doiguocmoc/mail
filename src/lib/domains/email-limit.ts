import { and, eq, inArray, isNull } from "drizzle-orm";
import type { getDb } from "@/db";
import { mailboxes, users } from "@/db/schema";

type Db = ReturnType<typeof getDb>;

export const DEFAULT_DOMAIN_MAX_MAILBOXES = 10;
export const MAX_DOMAIN_MAILBOXES_LIMIT = 1_000_000;

export type DomainEmailLimitCheck = {
	ok: boolean;
	used: number;
	limit: number | null;
};

export type DomainEmailQuota = {
	used: number;
	limit: number | null;
	remaining: number | null;
	atLimit: boolean;
	percent: number | null;
};

/** Computes used, limit, remaining creatable count, and usage percent for a domain. */
export function getDomainEmailQuota(used: number, rawMaxMailboxes: number | null | undefined): DomainEmailQuota {
	const safeUsed = Math.max(0, Number.isFinite(used) ? Math.floor(used) : 0);
	const limit = normalizeMaxMailboxes(rawMaxMailboxes ?? null);
	if (limit === null) {
		return { used: safeUsed, limit: null, remaining: null, atLimit: false, percent: null };
	}
	const remaining = Math.max(0, limit - safeUsed);
	const percent = Math.min(100, Math.round((safeUsed / limit) * 100));
	return { used: safeUsed, limit, remaining, atLimit: remaining === 0, percent };
}

/** Accepts `null` (unlimited) or a positive integer up to 1,000,000. */
export function isValidMaxMailboxes(value: unknown): value is number | null {
	if (value === null) return true;
	return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_DOMAIN_MAILBOXES_LIMIT;
}

/** Normalizes persisted or input limit values; invalid or empty values mean unlimited (`null`). */
export function normalizeMaxMailboxes(value: unknown): number | null {
	return isValidMaxMailboxes(value) ? value : null;
}

/** Parses optional text input from forms (`""` -> `null`). Returns `{ ok: false }` on invalid input. */
export function parseMaxMailboxesInput(raw: string): { ok: true; value: number | null } | { ok: false } {
	const trimmed = raw.trim();
	if (!trimmed) return { ok: true, value: null };
	if (!/^\d+$/.test(trimmed)) return { ok: false };
	const parsed = Number(trimmed);
	if (!isValidMaxMailboxes(parsed)) return { ok: false };
	return { ok: true, value: parsed };
}

/** Counts active (non-deleted) email mailboxes on a single domain. */
export async function countDomainEmails(db: Db, domainId: string): Promise<number> {
	const rows = await db
		.select({ id: mailboxes.id })
		.from(mailboxes)
		.innerJoin(users, eq(mailboxes.userId, users.id))
		.where(and(eq(mailboxes.domainId, domainId), isNull(users.deletedAt)));
	return rows.length;
}

/** Counts active (non-deleted) email mailboxes per domain in a single query. */
export async function countDomainEmailsByDomain(db: Db, domainIds: string[]): Promise<Map<string, number>> {
	const counts = new Map<string, number>();
	if (domainIds.length === 0) return counts;
	const rows = await db
		.select({ domainId: mailboxes.domainId })
		.from(mailboxes)
		.innerJoin(users, eq(mailboxes.userId, users.id))
		.where(and(inArray(mailboxes.domainId, domainIds), isNull(users.deletedAt)));
	for (const row of rows) {
		counts.set(row.domainId, (counts.get(row.domainId) ?? 0) + 1);
	}
	return counts;
}

export async function checkDomainEmailLimit(
	db: Db,
	domainId: string,
	rawMaxMailboxes: number | null | undefined,
): Promise<DomainEmailLimitCheck> {
	const limit = normalizeMaxMailboxes(rawMaxMailboxes ?? null);
	if (limit === null) return { ok: true, used: 0, limit: null };
	const used = await countDomainEmails(db, domainId);
	return { ok: used < limit, used, limit };
}

export function formatDomainEmailLimitError(check: DomainEmailLimitCheck): string {
	return `Domain email limit reached (${check.used}/${check.limit}). Increase the limit in domain settings to add more emails.`;
}
