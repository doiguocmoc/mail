import { randomInt } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { getDb, type AppDatabase } from "@/db";
import { imapMailboxes, imapMessageUids } from "@/db/schema";

const MAX_UID = 2_147_483_647;

function randomUidValidity(): number {
	return randomInt(1, MAX_UID);
}

/**
 * Fetch or create the `imap_mailboxes` row for a canonical folder key
 * (`<mailboxId>:<role>` or `<mailboxId>:f:<folderId>`).
 */
export async function ensureImapMailbox(db: AppDatabase, mailboxId: string, mailboxKey: string): Promise<{ uidValidity: number; uidNext: number }> {
	const [existing] = await db
		.select({ uidValidity: imapMailboxes.uidValidity, uidNext: imapMailboxes.uidNext })
		.from(imapMailboxes)
		.where(eq(imapMailboxes.mailboxKey, mailboxKey))
		.limit(1);
	if (existing) return existing;

	const uidValidity = randomUidValidity();
	await db
		.insert(imapMailboxes)
		.values({ mailboxKey, mailboxId, uidValidity, uidNext: 1 })
		.onConflictDoNothing();

	const [created] = await db
		.select({ uidValidity: imapMailboxes.uidValidity, uidNext: imapMailboxes.uidNext })
		.from(imapMailboxes)
		.where(eq(imapMailboxes.mailboxKey, mailboxKey))
		.limit(1);
	return created ?? { uidValidity, uidNext: 1 };
}

/**
 * Ensure every message ID in `orderedMessageIds` (sorted oldest-first) has a
 * stable, strictly increasing IMAP UID in `mailboxKey`.
 *
 * Returns `{ uidValidity, uidNext, uids: Map<messageId, uid> }`.
 */
export async function ensureMessageUids(
	env: AppEnv,
	mailboxId: string,
	mailboxKey: string,
	orderedMessageIds: string[],
): Promise<{ uidValidity: number; uidNext: number; uids: Map<string, number> }> {
	const db = getDb(env);
	const meta = await ensureImapMailbox(db, mailboxId, mailboxKey);
	const uids = new Map<string, number>();
	if (!orderedMessageIds.length) {
		return { uidValidity: meta.uidValidity, uidNext: meta.uidNext, uids };
	}

	// Read existing mappings in chunks so D1/SQLite/PG stay well under bind limits.
	const CHUNK = 200;
	for (let i = 0; i < orderedMessageIds.length; i += CHUNK) {
		const slice = orderedMessageIds.slice(i, i + CHUNK);
		const rows = await db
			.select({ messageId: imapMessageUids.messageId, uid: imapMessageUids.uid })
			.from(imapMessageUids)
			.where(and(eq(imapMessageUids.mailboxKey, mailboxKey), inArray(imapMessageUids.messageId, slice)));
		for (const row of rows) uids.set(row.messageId, row.uid);
	}

	const missing = orderedMessageIds.filter((id) => !uids.has(id));
	if (!missing.length) {
		return { uidValidity: meta.uidValidity, uidNext: meta.uidNext, uids };
	}

	let nextUid = meta.uidNext;
	for (const messageId of missing) {
		const id = `${mailboxKey}:${messageId}`;
		// Re-check in case another IMAP connection assigned this message concurrently.
		const [race] = await db
			.select({ uid: imapMessageUids.uid })
			.from(imapMessageUids)
			.where(and(eq(imapMessageUids.mailboxKey, mailboxKey), eq(imapMessageUids.messageId, messageId)))
			.limit(1);
		if (race) {
			uids.set(messageId, race.uid);
			continue;
		}
		const assigned = nextUid++;
		await db
			.insert(imapMessageUids)
			.values({ id, mailboxKey, messageId, uid: assigned })
			.onConflictDoNothing();
		uids.set(messageId, assigned);
	}

	if (nextUid > meta.uidNext) {
		await db
			.update(imapMailboxes)
			.set({ uidNext: nextUid })
			.where(eq(imapMailboxes.mailboxKey, mailboxKey));
	}

	return { uidValidity: meta.uidValidity, uidNext: nextUid, uids };
}

/** Assign a single UID (used by APPEND / COPY / MOVE for APPENDUID/COPYUID responses). */
export async function assignSingleMessageUid(
	env: AppEnv,
	mailboxId: string,
	mailboxKey: string,
	messageId: string,
): Promise<{ uidValidity: number; uid: number }> {
	const result = await ensureMessageUids(env, mailboxId, mailboxKey, [messageId]);
	return { uidValidity: result.uidValidity, uid: result.uids.get(messageId) ?? Math.max(1, result.uidNext - 1) };
}
