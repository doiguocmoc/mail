import { createServer, type Server, type Socket } from "node:net";
import { createServer as createTlsServer } from "node:tls";
import { and, asc, eq, isNull } from "drizzle-orm";
import PostalMime from "postal-mime";
import { getDb } from "@/db";
import { domains, folders, mailboxes, messageAttachments, messages } from "@/db/schema";
import { authenticateMailClient, type MailClientAuthResult } from "@/lib/auth/app-passwords";
import { joinEmailAddressList } from "@/lib/email/address";
import { storeMessageAttachments } from "@/lib/email/attachments";
import { deleteMessageWithObjects } from "@/lib/email/message-cleanup";
import { buildSnippet } from "@/lib/email/parse";
import { newId } from "@/lib/ids";
import {
	buildBodyStructure,
	buildEnvelope,
	decodeModifiedUtf7,
	encodeModifiedUtf7,
	ensureCrlf,
	expandFetchItems,
	filterHeaderLines,
	formatInternalDate,
	imapQuote,
	matchSequenceSet,
	parseBodyFetchToken,
	parseImapDate,
	parseImapFlagsList,
	splitRawHeadersAndBody,
	tokenizeImapArgs,
	type ImapToken,
} from "./imap-protocol";
import { assignSingleMessageUid, ensureImapMailbox, ensureMessageUids } from "./imap-uids";
import { estimateMessageSize, loadMessageRawMime } from "./mime";
import { toTlsServerOptions, type MailTlsConfig } from "./tls";

type SystemRole = "inbox" | "sent" | "drafts" | "archive" | "junk" | "trash";

type ImapFolderDescriptor = {
	/** Wire name (Modified UTF-7). */
	wireName: string;
	/** Canonical display name. */
	displayName: string;
	/** Stable UID table key (`<mailboxId>:<role>` or `<mailboxId>:f:<folderId>`). */
	key: string;
	mailboxId: string;
	kind: "role" | "folder";
	role?: SystemRole;
	folderId?: string;
	specialUse?: string;
};

type MessageRow = typeof messages.$inferSelect;
type AttachmentRow = typeof messageAttachments.$inferSelect;

type SnapshotMessage = {
	row: MessageRow;
	uid: number;
	seq: number;
};

const SYSTEM_FOLDERS: Array<{ role: SystemRole; name: string; status: string; specialUse?: string }> = [
	{ role: "inbox", name: "INBOX", status: "received" },
	{ role: "sent", name: "Sent", status: "sent", specialUse: "\\Sent" },
	{ role: "drafts", name: "Drafts", status: "draft", specialUse: "\\Drafts" },
	{ role: "archive", name: "Archive", status: "archived", specialUse: "\\Archive" },
	{ role: "junk", name: "Junk", status: "spam", specialUse: "\\Junk" },
	{ role: "trash", name: "Trash", status: "trash", specialUse: "\\Trash" },
];

const IDLE_POLL_MS = 4000;
const SOCKET_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes (RFC 3501 recommendation for IDLE)
const MAX_APPEND_BYTES = 36 * 1024 * 1024;
const MAX_CONNECTIONS = 200;

function statusConditionForFolder(folder: ImapFolderDescriptor, userId: string, rows: MessageRow[]): MessageRow[] {
	return rows.filter((row) => {
		if (row.mailboxId !== folder.mailboxId) return false;
		if (row.privateDraft && row.userId !== userId) return false;
		if (folder.kind === "folder") return row.folderId === folder.folderId;
		if (row.folderId) return false;
		switch (folder.role) {
			case "inbox":
				return row.status === "received";
			case "sent":
				return row.status === "sent" || row.status === "queued" || row.status === "failed";
			case "drafts":
				return row.status === "draft";
			case "archive":
				return row.status === "archived";
			case "junk":
				return row.status === "spam";
			case "trash":
				return row.status === "trash";
			default:
				return false;
		}
	});
}

function targetStatusForRole(role: SystemRole): string {
	switch (role) {
		case "inbox":
			return "received";
		case "sent":
			return "sent";
		case "drafts":
			return "draft";
		case "archive":
			return "archived";
		case "junk":
			return "spam";
		case "trash":
			return "trash";
	}
}

function flagsForMessage(row: MessageRow, uid: number, deletedUids: Set<number>): string[] {
	const flags: string[] = [];
	if (row.read || row.direction === "outbound") flags.push("\\Seen");
	if (row.starred) flags.push("\\Flagged");
	if (row.status === "draft") flags.push("\\Draft");
	if (deletedUids.has(uid)) flags.push("\\Deleted");
	return flags;
}

function matchFolderPattern(folderName: string, reference: string, pattern: string): boolean {
	const fullPattern = (reference + pattern).replace(/\/+/g, "/");
	if (!fullPattern) return false;
	const escaped = fullPattern
		.replace(/[.+^${}()|[\]\\]/g, "\\$&")
		.replace(/\*/g, ".*")
		.replace(/%/g, "[^/]*");
	const re = new RegExp(`^${escaped}$`, fullPattern.toUpperCase() === "INBOX" ? "i" : "");
	if (folderName.toUpperCase() === "INBOX" && fullPattern.toUpperCase() === "INBOX") return true;
	return re.test(folderName);
}

class ImapSession {
	private buffer: Buffer = Buffer.alloc(0);
	private auth: MailClientAuthResult | null = null;
	private selected: ImapFolderDescriptor | null = null;
	private readOnly = false;
	private uidValidity = 1;
	private uidNext = 1;
	private snapshot: SnapshotMessage[] = [];
	private deletedUids = new Set<number>();
	private subscribed = new Set<string>();
	private idleTag: string | null = null;
	private idleTimer: NodeJS.Timeout | null = null;
	private pendingLiteral: { size: number; prefixLine: string; chunks: Buffer[]; received: number } | null = null;
	private pendingContinuation: ((line: string) => void) | null = null;
	private processing = false;
	private queue: Array<{ line: string; literal?: Buffer }> = [];
	private closed = false;
	private readonly capabilities: string;

	constructor(
		private readonly socket: Socket,
		private readonly env: AppEnv,
		private readonly isTls: boolean,
		private readonly onClose: () => void,
	) {
		this.capabilities = [
			"IMAP4rev1",
			"LITERAL+",
			"UIDPLUS",
			"MOVE",
			"IDLE",
			"NAMESPACE",
			"SPECIAL-USE",
			"ID",
			"UNSELECT",
			"SASL-IR",
			"AUTH=PLAIN",
			"AUTH=LOGIN",
		].join(" ");

		socket.setTimeout(SOCKET_TIMEOUT_MS);
		socket.on("timeout", () => this.terminate());
		socket.on("error", () => this.terminate());
		socket.on("close", () => this.cleanup());
		socket.on("data", (chunk: Buffer) => this.onData(chunk));

		this.send(`* OK [CAPABILITY ${this.capabilities}] LBK Mail IMAP4rev1 ready`);
	}

	private send(line: string): void {
		if (this.closed || this.socket.destroyed) return;
		this.socket.write(`${line}\r\n`);
	}

	private sendRaw(buf: Buffer): void {
		if (this.closed || this.socket.destroyed) return;
		this.socket.write(buf);
	}

	private terminate(): void {
		this.cleanup();
		if (!this.socket.destroyed) this.socket.end();
	}

	private cleanup(): void {
		if (this.closed) return;
		this.closed = true;
		this.stopIdle();
		if (this.pendingContinuation) {
			const resolve = this.pendingContinuation;
			this.pendingContinuation = null;
			resolve("");
		}
		this.onClose();
	}

	private stopIdle(): void {
		if (this.idleTimer) {
			clearInterval(this.idleTimer);
			this.idleTimer = null;
		}
	}

	private onData(chunk: Buffer): void {
		if (this.closed) return;
		this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;

		while (this.buffer.length > 0 && !this.closed) {
			if (this.pendingLiteral) {
				const remaining = this.pendingLiteral.size - this.pendingLiteral.received;
				const take = Math.min(remaining, this.buffer.length);
				this.pendingLiteral.chunks.push(this.buffer.subarray(0, take));
				this.pendingLiteral.received += take;
				this.buffer = this.buffer.subarray(take);
				if (this.pendingLiteral.received >= this.pendingLiteral.size) {
					const nlIdx = this.buffer.indexOf("\n");
					if (nlIdx < 0) return; // Wait for trailing CRLF after literal.
					const suffix = this.buffer.subarray(0, nlIdx + 1).toString("utf8").replace(/\r?\n$/, "");
					this.buffer = this.buffer.subarray(nlIdx + 1);
					const litBuf = Buffer.concat(this.pendingLiteral.chunks);
					const fullLine = `${this.pendingLiteral.prefixLine} ${suffix}`.trim();
					this.pendingLiteral = null;
					this.enqueue(fullLine, litBuf);
				}
				continue;
			}

			const nlIdx = this.buffer.indexOf("\n");
			if (nlIdx < 0) return;
			const rawLine = this.buffer.subarray(0, nlIdx + 1).toString("utf8").replace(/\r?\n$/, "");
			this.buffer = this.buffer.subarray(nlIdx + 1);

			// Deliver SASL continuation responses directly to the awaiting AUTHENTICATE command
			// instead of enqueueing them as a new command (which would deadlock `drain()`).
			if (this.pendingContinuation) {
				const resolve = this.pendingContinuation;
				this.pendingContinuation = null;
				resolve(rawLine);
				continue;
			}

			// Handle IDLE DONE immediately.
			if (this.idleTag && rawLine.trim().toUpperCase() === "DONE") {
				const tag = this.idleTag;
				this.idleTag = null;
				this.stopIdle();
				this.send(`${tag} OK IDLE terminated`);
				continue;
			}

			// Handle IMAP literals (`{123}\r\n` or `{123+}\r\n`).
			const litMatch = rawLine.match(/^(.*?)\{(\d+)(\+)?\}$/);
			if (litMatch) {
				const size = Number.parseInt(litMatch[2], 10);
				const nonSync = litMatch[3] === "+";
				if (!Number.isFinite(size) || size < 0 || size > MAX_APPEND_BYTES) {
					const tag = rawLine.split(/\s+/)[0] || "*";
					this.send(`${tag} NO Literal size exceeds limit`);
					return;
				}
				this.pendingLiteral = { size, prefixLine: litMatch[1].trimEnd(), chunks: [], received: 0 };
				if (!nonSync) this.send("+ Ready for literal data");
				continue;
			}

			this.enqueue(rawLine);
		}
	}

	private enqueue(line: string, literal?: Buffer): void {
		this.queue.push({ line, literal });
		if (!this.processing) void this.drain();
	}

	private async drain(): Promise<void> {
		this.processing = true;
		while (this.queue.length > 0 && !this.closed) {
			const next = this.queue.shift()!;
			try {
				await this.handleCommand(next.line, next.literal);
			} catch (error) {
				const tag = next.line.split(/\s+/)[0] || "*";
				console.error("IMAP command error", error);
				this.send(`${tag} NO Server error processing command`);
			}
		}
		this.processing = false;
	}

	private async listFolders(): Promise<ImapFolderDescriptor[]> {
		if (!this.auth) return [];
		const db = getDb(this.env);
		const result: ImapFolderDescriptor[] = [];

		for (const mailboxId of this.auth.accessibleMailboxIds) {
			const isPrimary = mailboxId === this.auth.primaryMailboxId;
			let prefix = "";
			if (!isPrimary) {
				const [box] = await db
					.select({ localPart: mailboxes.localPart, hostname: domains.hostname })
					.from(mailboxes)
					.innerJoin(domains, eq(mailboxes.domainId, domains.id))
					.where(eq(mailboxes.id, mailboxId))
					.limit(1);
				if (!box) continue;
				prefix = `Shared/${box.localPart}@${box.hostname}/`;
			}

			for (const sys of SYSTEM_FOLDERS) {
				const displayName = prefix ? `${prefix}${sys.name}` : sys.name;
				result.push({
					wireName: encodeModifiedUtf7(displayName),
					displayName,
					key: `${mailboxId}:${sys.role}`,
					mailboxId,
					kind: "role",
					role: sys.role,
					specialUse: sys.specialUse,
				});
			}

			const custom = await db
				.select({ id: folders.id, name: folders.name })
				.from(folders)
				.where(eq(folders.mailboxId, mailboxId))
				.orderBy(asc(folders.name));

			for (const folder of custom) {
				const displayName = prefix ? `${prefix}${folder.name}` : folder.name;
				result.push({
					wireName: encodeModifiedUtf7(displayName),
					displayName,
					key: `${mailboxId}:f:${folder.id}`,
					mailboxId,
					kind: "folder",
					folderId: folder.id,
				});
			}
		}

		return result;
	}

	private async findFolder(rawName: string): Promise<ImapFolderDescriptor | null> {
		const decoded = decodeModifiedUtf7(rawName).trim();
		const all = await this.listFolders();
		const exact = all.find((f) => f.displayName === decoded || f.wireName === rawName);
		if (exact) return exact;
		// RFC 3501: INBOX is case-insensitive.
		if (decoded.toUpperCase() === "INBOX") {
			return all.find((f) => f.mailboxId === this.auth?.primaryMailboxId && f.role === "inbox") ?? null;
		}
		// Match common localized/alias folder names used by mail clients.
		const lower = decoded.toLowerCase();
		return all.find((f) => f.displayName.toLowerCase() === lower) ?? null;
	}

	private async loadFolderSnapshot(folder: ImapFolderDescriptor): Promise<{ uidValidity: number; uidNext: number; messages: SnapshotMessage[] }> {
		const db = getDb(this.env);
		const rows = await db
			.select()
			.from(messages)
			.where(eq(messages.mailboxId, folder.mailboxId))
			.orderBy(asc(messages.createdAt), asc(messages.id));

		const matched = statusConditionForFolder(folder, this.auth!.auth.userId, rows);
		const { uidValidity, uidNext, uids } = await ensureMessageUids(
			this.env,
			folder.mailboxId,
			folder.key,
			matched.map((r) => r.id),
		);

		const snap: SnapshotMessage[] = matched
			.map((row) => ({ row, uid: uids.get(row.id) ?? 1, seq: 0 }))
			.sort((a, b) => a.uid - b.uid);
		snap.forEach((entry, idx) => {
			entry.seq = idx + 1;
		});
		return { uidValidity, uidNext, messages: snap };
	}

	private async syncSelectedSnapshot(announce: boolean): Promise<void> {
		if (!this.selected || !this.auth) return;
		const prev = this.snapshot;
		const prevByUid = new Map(prev.map((m) => [m.uid, m]));
		const next = await this.loadFolderSnapshot(this.selected);
		this.uidValidity = next.uidValidity;
		this.uidNext = next.uidNext;

		if (!announce) {
			this.snapshot = next.messages;
			return;
		}

		// Announce expunges in reverse sequence order so indices stay valid.
		const nextUids = new Set(next.messages.map((m) => m.uid));
		for (let i = prev.length - 1; i >= 0; i--) {
			if (!nextUids.has(prev[i].uid)) {
				this.send(`* ${prev[i].seq} EXPUNGE`);
				this.deletedUids.delete(prev[i].uid);
			}
		}

		// Announce count changes.
		if (next.messages.length > prev.length) {
			this.send(`* ${next.messages.length} EXISTS`);
			this.send(`* 0 RECENT`);
		}

		// Announce flag changes on surviving messages.
		for (const item of next.messages) {
			const old = prevByUid.get(item.uid);
			if (!old) continue;
			if (old.row.read !== item.row.read || old.row.starred !== item.row.starred) {
				const flags = flagsForMessage(item.row, item.uid, this.deletedUids).join(" ");
				this.send(`* ${item.seq} FETCH (UID ${item.uid} FLAGS (${flags}))`);
			}
		}

		this.snapshot = next.messages;
	}

	private async handleCommand(line: string, literal?: Buffer): Promise<void> {
		const trimmed = line.trim();
		if (!trimmed) return;
		const sp = trimmed.indexOf(" ");
		if (sp < 0) return;
		const tag = trimmed.slice(0, sp);
		const rest = trimmed.slice(sp + 1).trim();
		const sp2 = rest.indexOf(" ");
		const cmd = (sp2 < 0 ? rest : rest.slice(0, sp2)).toUpperCase();
		const argStr = sp2 < 0 ? "" : rest.slice(sp2 + 1).trim();
		const args = tokenizeImapArgs(argStr);

		// Commands permitted in any state
		if (cmd === "CAPABILITY") {
			this.send(`* CAPABILITY ${this.capabilities}`);
			this.send(`${tag} OK CAPABILITY completed`);
			return;
		}
		if (cmd === "ID") {
			this.send(`* ID ("name" "LBK Mail" "vendor" "LBK Mail" "support-url" "https://github.com/doiguocmoc/mail")`);
			this.send(`${tag} OK ID completed`);
			return;
		}
		if (cmd === "NOOP") {
			if (this.selected) await this.syncSelectedSnapshot(true);
			this.send(`${tag} OK NOOP completed`);
			return;
		}
		if (cmd === "LOGOUT") {
			this.send("* BYE LBK Mail IMAP logging out");
			this.send(`${tag} OK LOGOUT completed`);
			this.terminate();
			return;
		}

		// Authentication commands
		if (cmd === "LOGIN") {
			if (!this.isTls && process.env.MAIL_ALLOW_INSECURE_AUTH !== "1") {
				this.send(`${tag} NO [PRIVACYREQUIRED] TLS is required`);
				return;
			}
			const username = typeof args[0] === "string" ? args[0] : "";
			const password = typeof args[1] === "string" ? args[1] : literal ? literal.toString("utf8") : "";
			await this.doLogin(tag, username, password);
			return;
		}

		if (cmd === "AUTHENTICATE") {
			if (!this.isTls && process.env.MAIL_ALLOW_INSECURE_AUTH !== "1") {
				this.send(`${tag} NO [PRIVACYREQUIRED] TLS is required`);
				return;
			}
			const mech = typeof args[0] === "string" ? args[0].toUpperCase() : "";
			if (mech === "PLAIN") {
				let b64 = typeof args[1] === "string" ? args[1] : "";
				if (!b64) {
					this.send("+ ");
					b64 = await this.readNextLine();
				}
				if (b64.trim() === "*") {
					this.send(`${tag} BAD Authentication cancelled`);
					return;
				}
				const decoded = Buffer.from(b64.trim(), "base64").toString("utf8");
				const parts = decoded.split("\0");
				const username = parts.length >= 3 ? parts[1] : parts[0] || "";
				const password = parts.length >= 3 ? parts[2] : parts[1] || "";
				await this.doLogin(tag, username, password);
				return;
			}
			if (mech === "LOGIN") {
				let userB64 = typeof args[1] === "string" ? args[1] : "";
				if (!userB64) {
					this.send("+ VXNlcm5hbWU6");
					userB64 = await this.readNextLine();
				}
				if (userB64.trim() === "*") {
					this.send(`${tag} BAD Authentication cancelled`);
					return;
				}
				this.send("+ UGFzc3dvcmQ6");
				const passB64 = await this.readNextLine();
				if (passB64.trim() === "*") {
					this.send(`${tag} BAD Authentication cancelled`);
					return;
				}
				const username = Buffer.from(userB64.trim(), "base64").toString("utf8");
				const password = Buffer.from(passB64.trim(), "base64").toString("utf8");
				await this.doLogin(tag, username, password);
				return;
			}
			this.send(`${tag} NO Unsupported authentication mechanism`);
			return;
		}

		if (!this.auth) {
			this.send(`${tag} NO Authenticate first`);
			return;
		}

		// Authenticated-state commands
		switch (cmd) {
			case "NAMESPACE":
				this.send(`* NAMESPACE (("" "/")) NIL (("Shared/" "/"))`);
				this.send(`${tag} OK NAMESPACE completed`);
				return;
			case "LIST":
			case "LSUB":
			case "XLIST": {
				const ref = typeof args[0] === "string" ? decodeModifiedUtf7(args[0]) : "";
				const pat = typeof args[1] === "string" ? decodeModifiedUtf7(args[1]) : "*";
				if (pat === "") {
					this.send(`* ${cmd} (\\Noselect) "/" ""`);
					this.send(`${tag} OK ${cmd} completed`);
					return;
				}
				const foldersList = await this.listFolders();
				for (const folder of foldersList) {
					if (!matchFolderPattern(folder.displayName, ref, pat)) continue;
					if (cmd === "LSUB" && this.subscribed.size > 0 && !this.subscribed.has(folder.wireName) && folder.displayName !== "INBOX") {
						continue;
					}
					const attrs = ["\\HasNoChildren"];
					if (folder.specialUse && (cmd === "LIST" || cmd === "XLIST")) attrs.unshift(folder.specialUse);
					this.send(`* ${cmd} (${attrs.join(" ")}) "/" ${imapQuote(folder.wireName)}`);
				}
				this.send(`${tag} OK ${cmd} completed`);
				return;
			}
			case "SUBSCRIBE": {
				if (typeof args[0] === "string") this.subscribed.add(args[0]);
				this.send(`${tag} OK SUBSCRIBE completed`);
				return;
			}
			case "UNSUBSCRIBE": {
				if (typeof args[0] === "string") this.subscribed.delete(args[0]);
				this.send(`${tag} OK UNSUBSCRIBE completed`);
				return;
			}
			case "STATUS": {
				const name = typeof args[0] === "string" ? args[0] : "";
				const folder = await this.findFolder(name);
				if (!folder) {
					this.send(`${tag} NO Mailbox does not exist`);
					return;
				}
				const snap = await this.loadFolderSnapshot(folder);
				const requested = Array.isArray(args[1]) ? args[1].map((t) => String(t).toUpperCase()) : [];
				const unseen = snap.messages.filter((m) => !m.row.read && m.row.direction !== "outbound").length;
				const pairs: string[] = [];
				for (const item of requested) {
					if (item === "MESSAGES") pairs.push(`MESSAGES ${snap.messages.length}`);
					else if (item === "RECENT") pairs.push(`RECENT 0`);
					else if (item === "UNSEEN") pairs.push(`UNSEEN ${unseen}`);
					else if (item === "UIDNEXT") pairs.push(`UIDNEXT ${snap.uidNext}`);
					else if (item === "UIDVALIDITY") pairs.push(`UIDVALIDITY ${snap.uidValidity}`);
				}
				this.send(`* STATUS ${imapQuote(folder.wireName)} (${pairs.join(" ")})`);
				this.send(`${tag} OK STATUS completed`);
				return;
			}
			case "SELECT":
			case "EXAMINE": {
				const name = typeof args[0] === "string" ? args[0] : "";
				const folder = await this.findFolder(name);
				if (!folder) {
					this.send(`${tag} NO Mailbox does not exist`);
					return;
				}
				const snap = await this.loadFolderSnapshot(folder);
				this.selected = folder;
				this.readOnly = cmd === "EXAMINE";
				this.uidValidity = snap.uidValidity;
				this.uidNext = snap.uidNext;
				this.snapshot = snap.messages;
				this.deletedUids.clear();

				const firstUnseen = snap.messages.find((m) => !m.row.read && m.row.direction !== "outbound");
				this.send(`* FLAGS (\\Seen \\Flagged \\Deleted \\Draft \\Answered)`);
				this.send(`* OK [PERMANENTFLAGS (\\Seen \\Flagged \\Deleted \\Draft \\*)] Flags permitted`);
				this.send(`* ${snap.messages.length} EXISTS`);
				this.send(`* 0 RECENT`);
				if (firstUnseen) this.send(`* OK [UNSEEN ${firstUnseen.seq}] First unseen`);
				this.send(`* OK [UIDVALIDITY ${snap.uidValidity}] UIDs valid`);
				this.send(`* OK [UIDNEXT ${snap.uidNext}] Predicted next UID`);
				this.send(`${tag} OK [${this.readOnly ? "READ-ONLY" : "READ-WRITE"}] ${cmd} completed`);
				return;
			}
			case "CLOSE": {
				if (this.selected && !this.readOnly && this.deletedUids.size > 0) {
					await this.expungeUids(this.deletedUids, false);
				}
				this.selected = null;
				this.snapshot = [];
				this.deletedUids.clear();
				this.send(`${tag} OK CLOSE completed`);
				return;
			}
			case "UNSELECT": {
				this.selected = null;
				this.snapshot = [];
				this.deletedUids.clear();
				this.send(`${tag} OK UNSELECT completed`);
				return;
			}
			case "CREATE": {
				await this.handleCreate(tag, typeof args[0] === "string" ? args[0] : "");
				return;
			}
			case "DELETE": {
				await this.handleDeleteFolder(tag, typeof args[0] === "string" ? args[0] : "");
				return;
			}
			case "RENAME": {
				await this.handleRenameFolder(tag, typeof args[0] === "string" ? args[0] : "", typeof args[1] === "string" ? args[1] : "");
				return;
			}
			case "APPEND": {
				await this.handleAppend(tag, args, literal);
				return;
			}
			case "IDLE": {
				this.idleTag = tag;
				this.send("+ idling");
				this.idleTimer = setInterval(() => {
					void this.syncSelectedSnapshot(true).catch(() => undefined);
				}, IDLE_POLL_MS);
				return;
			}
			case "CHECK": {
				if (this.selected) await this.syncSelectedSnapshot(true);
				this.send(`${tag} OK CHECK completed`);
				return;
			}
		}

		// Selected-state commands
		if (!this.selected) {
			this.send(`${tag} NO Select a mailbox first`);
			return;
		}

		if (cmd === "UID") {
			const sub = typeof args[0] === "string" ? args[0].toUpperCase() : "";
			const subArgs = args.slice(1);
			if (sub === "FETCH") await this.handleFetch(tag, subArgs, true);
			else if (sub === "SEARCH") await this.handleSearch(tag, subArgs, true);
			else if (sub === "STORE") await this.handleStore(tag, subArgs, true);
			else if (sub === "COPY") await this.handleCopyOrMove(tag, subArgs, true, false);
			else if (sub === "MOVE") await this.handleCopyOrMove(tag, subArgs, true, true);
			else if (sub === "EXPUNGE") await this.handleUidExpunge(tag, typeof subArgs[0] === "string" ? subArgs[0] : "");
			else this.send(`${tag} BAD Unsupported UID subcommand`);
			return;
		}

		switch (cmd) {
			case "FETCH":
				await this.handleFetch(tag, args, false);
				return;
			case "SEARCH":
				await this.handleSearch(tag, args, false);
				return;
			case "STORE":
				await this.handleStore(tag, args, false);
				return;
			case "COPY":
				await this.handleCopyOrMove(tag, args, false, false);
				return;
			case "MOVE":
				await this.handleCopyOrMove(tag, args, false, true);
				return;
			case "EXPUNGE":
				await this.expungeUids(this.deletedUids, true);
				this.send(`${tag} OK EXPUNGE completed`);
				return;
			default:
				this.send(`${tag} BAD Command not implemented: ${cmd}`);
		}
	}

	private readNextLine(): Promise<string> {
		if (this.closed) return Promise.resolve("");
		const idx = this.buffer.indexOf("\n");
		if (idx >= 0) {
			const line = this.buffer.subarray(0, idx + 1).toString("utf8").replace(/\r?\n$/, "");
			this.buffer = this.buffer.subarray(idx + 1);
			return Promise.resolve(line);
		}
		return new Promise((resolve) => {
			this.pendingContinuation = resolve;
		});
	}

	private async doLogin(tag: string, username: string, password: string): Promise<void> {
		const res = await authenticateMailClient(this.env, {
			username,
			password,
			protocol: "imap",
			clientIp: this.socket.remoteAddress ?? null,
		});
		if (res === "throttled") {
			this.send(`${tag} NO [LIMIT] Too many failed login attempts`);
			return;
		}
		if (!res) {
			this.send(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials`);
			return;
		}
		this.auth = res;
		this.send(`${tag} OK [CAPABILITY ${this.capabilities}] Logged in`);
	}

	private selectMatching(setStr: string, useUid: boolean): SnapshotMessage[] {
		if (!this.snapshot.length) return [];
		const max = useUid ? this.snapshot[this.snapshot.length - 1].uid : this.snapshot.length;
		return this.snapshot.filter((item) => matchSequenceSet(setStr, useUid ? item.uid : item.seq, max));
	}

	private async handleFetch(tag: string, args: ImapToken[], useUid: boolean): Promise<void> {
		const setStr = typeof args[0] === "string" ? args[0] : "";
		const rawItems = args.slice(1);
		const items = expandFetchItems(rawItems);
		if (useUid && !items.some((i) => i.toUpperCase() === "UID")) items.unshift("UID");

		const targets = this.selectMatching(setStr, useUid);
		const db = getDb(this.env);

		for (const item of targets) {
			const parts: string[] = [];
			const attachmentsCache: { loaded: boolean; rows: AttachmentRow[] } = { loaded: false, rows: [] };
			const rawState: { buf: Buffer | null } = { buf: null };
			const getAtts = async (): Promise<AttachmentRow[]> => {
				if (!attachmentsCache.loaded) {
					attachmentsCache.rows = await db
						.select()
						.from(messageAttachments)
						.where(and(eq(messageAttachments.messageId, item.row.id), isNull(messageAttachments.trashedAt)));
					attachmentsCache.loaded = true;
				}
				return attachmentsCache.rows;
			};
			const getRaw = async (): Promise<Buffer> => {
				if (!rawState.buf) rawState.buf = ensureCrlf(await loadMessageRawMime(this.env, item.row));
				return rawState.buf;
			};

			const pendingLiterals: Array<{ label: string; bytes: Buffer }> = [];
			let markSeen = false;

			for (const token of items) {
				const upper = token.toUpperCase();
				if (upper === "UID") {
					parts.push(`UID ${item.uid}`);
				} else if (upper === "FLAGS") {
					parts.push(`FLAGS (${flagsForMessage(item.row, item.uid, this.deletedUids).join(" ")})`);
				} else if (upper === "INTERNALDATE") {
					parts.push(`INTERNALDATE ${formatInternalDate(item.row.createdAt)}`);
				} else if (upper === "RFC822.SIZE") {
					const atts = await getAtts();
					const attBytes = atts.reduce((sum, a) => sum + a.size, 0);
					parts.push(`RFC822.SIZE ${rawState.buf ? rawState.buf.length : estimateMessageSize(item.row, attBytes)}`);
				} else if (upper === "ENVELOPE") {
					parts.push(`ENVELOPE ${buildEnvelope(item.row)}`);
				} else if (upper === "BODY" || upper === "BODYSTRUCTURE") {
					const atts = await getAtts();
					parts.push(`${upper} ${buildBodyStructure(item.row, atts, upper === "BODYSTRUCTURE")}`);
				} else {
					const parsed = parseBodyFetchToken(token);
					if (!parsed) continue;
					if (!parsed.peek && !this.readOnly && !item.row.read) markSeen = true;
					const raw = await getRaw();
					let data: Buffer;
					const sectionUpper = parsed.section.toUpperCase();
					if (sectionUpper === "") {
						data = raw;
					} else if (sectionUpper === "HEADER") {
						data = Buffer.from(`${splitRawHeadersAndBody(raw).headerText}\r\n`, "utf8");
					} else if (sectionUpper === "TEXT") {
						data = splitRawHeadersAndBody(raw).bodyBuf;
					} else if (sectionUpper.startsWith("HEADER.FIELDS.NOT")) {
						const fieldList = extractFieldList(parsed.section);
						data = filterHeaderLines(splitRawHeadersAndBody(raw).headerText, fieldList, true);
					} else if (sectionUpper.startsWith("HEADER.FIELDS")) {
						const fieldList = extractFieldList(parsed.section);
						data = filterHeaderLines(splitRawHeadersAndBody(raw).headerText, fieldList, false);
					} else {
						// Individual MIME part fallback: return body text or attachment bytes if requested.
						const sectionNum = Number.parseInt(sectionUpper.split(".")[0], 10);
						if (sectionNum === 1) {
							data = Buffer.from(item.row.textBody ?? item.row.htmlBody ?? "", "utf8");
						} else if (sectionNum >= 2) {
							const atts = await getAtts();
							const att = atts[sectionNum - 2];
							if (att) {
								const obj = await this.env.BUCKET.get(att.r2Key).catch(() => null);
								data = obj ? Buffer.from(await obj.arrayBuffer()) : Buffer.alloc(0);
							} else {
								data = Buffer.alloc(0);
							}
						} else {
							data = Buffer.alloc(0);
						}
					}

					if (parsed.partialStart !== null) {
						const start = Math.min(parsed.partialStart, data.length);
						const end = parsed.partialLength !== null ? Math.min(start + parsed.partialLength, data.length) : data.length;
						data = data.subarray(start, end);
					}
					pendingLiterals.push({ label: parsed.rawToken, bytes: data });
				}
			}

			if (markSeen) {
				item.row.read = true;
				await db.update(messages).set({ read: true }).where(eq(messages.id, item.row.id)).catch(() => undefined);
				if (!parts.some((p) => p.startsWith("FLAGS "))) {
					parts.push(`FLAGS (${flagsForMessage(item.row, item.uid, this.deletedUids).join(" ")})`);
				}
			}

			let line = `* ${item.seq} FETCH (${parts.join(" ")}`;
			if (!pendingLiterals.length) {
				this.send(`${line})`);
			} else {
				for (const lit of pendingLiterals) {
					const sep = line.endsWith("(") ? "" : " ";
					this.sendRaw(Buffer.from(`${line}${sep}${lit.label} {${lit.bytes.length}}\r\n`, "utf8"));
					this.sendRaw(lit.bytes);
					line = "";
				}
				this.send(")");
			}
		}

		this.send(`${tag} OK ${useUid ? "UID " : ""}FETCH completed`);
	}

	private async handleSearch(tag: string, args: ImapToken[], useUid: boolean): Promise<void> {
		const matched = this.snapshot.filter((item) => matchesSearchCriteria(item, args, this.deletedUids, this.snapshot));
		const nums = matched.map((item) => (useUid ? item.uid : item.seq));
		this.send(`* SEARCH${nums.length ? ` ${nums.join(" ")}` : ""}`);
		this.send(`${tag} OK ${useUid ? "UID " : ""}SEARCH completed`);
	}

	private async handleStore(tag: string, args: ImapToken[], useUid: boolean): Promise<void> {
		if (this.readOnly) {
			this.send(`${tag} NO Mailbox is read-only`);
			return;
		}
		const setStr = typeof args[0] === "string" ? args[0] : "";
		const actionRaw = typeof args[1] === "string" ? args[1].toUpperCase() : "";
		const silent = actionRaw.endsWith(".SILENT");
		const op = actionRaw.replace(/\.SILENT$/, "");
		const flagTokens = Array.isArray(args[2]) ? args[2] : args.slice(2);
		const targetFlags = new Set(flagTokens.map((f) => String(f).toLowerCase()));

		const targets = this.selectMatching(setStr, useUid);
		const db = getDb(this.env);

		for (const item of targets) {
			const current = new Set(flagsForMessage(item.row, item.uid, this.deletedUids).map((f) => f.toLowerCase()));
			let next: Set<string>;
			if (op === "FLAGS") next = new Set(targetFlags);
			else if (op === "+FLAGS") next = new Set([...current, ...targetFlags]);
			else if (op === "-FLAGS") {
				next = new Set(current);
				for (const f of targetFlags) next.delete(f);
			} else {
				this.send(`${tag} BAD Invalid STORE action`);
				return;
			}

			const nextRead = next.has("\\seen");
			const nextStarred = next.has("\\flagged");
			if (nextRead !== item.row.read || nextStarred !== item.row.starred) {
				item.row.read = nextRead;
				item.row.starred = nextStarred;
				await db.update(messages).set({ read: nextRead, starred: nextStarred }).where(eq(messages.id, item.row.id));
			}
			if (next.has("\\deleted")) this.deletedUids.add(item.uid);
			else this.deletedUids.delete(item.uid);

			if (!silent) {
				const outFlags = flagsForMessage(item.row, item.uid, this.deletedUids).join(" ");
				this.send(`* ${item.seq} FETCH (UID ${item.uid} FLAGS (${outFlags}))`);
			}
		}

		this.send(`${tag} OK ${useUid ? "UID " : ""}STORE completed`);
	}

	private async handleCopyOrMove(tag: string, args: ImapToken[], useUid: boolean, isMove: boolean): Promise<void> {
		const setStr = typeof args[0] === "string" ? args[0] : "";
		const destName = typeof args[1] === "string" ? args[1] : "";
		const dest = await this.findFolder(destName);
		if (!dest) {
			this.send(`${tag} NO [TRYCREATE] Destination mailbox does not exist`);
			return;
		}
		if (this.readOnly && isMove) {
			this.send(`${tag} NO Mailbox is read-only`);
			return;
		}

		const targets = this.selectMatching(setStr, useUid);
		const db = getDb(this.env);
		const srcUids: number[] = [];
		const dstUids: number[] = [];
		const destMeta = await ensureImapMailbox(db, dest.mailboxId, dest.key);

		for (const item of targets) {
			srcUids.push(item.uid);
			if (isMove) {
				const updateData: Partial<MessageRow> = {
					mailboxId: dest.mailboxId,
					folderId: dest.kind === "folder" ? dest.folderId! : null,
					status: dest.kind === "role" ? targetStatusForRole(dest.role!) : item.row.status,
				};
				await db.update(messages).set(updateData).where(eq(messages.id, item.row.id));
				const assigned = await assignSingleMessageUid(this.env, dest.mailboxId, dest.key, item.row.id);
				dstUids.push(assigned.uid);
			} else {
				// COPY duplicates the message row into the target mailbox/folder.
				const copyId = newId("msg");
				let rawR2Key: string | null = null;
				if (item.row.rawR2Key) {
					const obj = await this.env.BUCKET.get(item.row.rawR2Key).catch(() => null);
					if (obj) {
						rawR2Key = `imap/${copyId}.eml`;
						await this.env.BUCKET.put(rawR2Key, await obj.arrayBuffer(), { httpMetadata: { contentType: "message/rfc822" } });
					}
				}
				await db.insert(messages).values({
					...item.row,
					id: copyId,
					mailboxId: dest.mailboxId,
					folderId: dest.kind === "folder" ? dest.folderId! : null,
					status: dest.kind === "role" ? targetStatusForRole(dest.role!) : item.row.status,
					rawR2Key,
				});
				const assigned = await assignSingleMessageUid(this.env, dest.mailboxId, dest.key, copyId);
				dstUids.push(assigned.uid);
			}
		}

		const copyUidCode = srcUids.length ? `[COPYUID ${destMeta.uidValidity} ${srcUids.join(",")} ${dstUids.join(",")}] ` : "";
		if (isMove) {
			await this.syncSelectedSnapshot(true);
			this.send(`* OK ${copyUidCode}Moved`);
			this.send(`${tag} OK MOVE completed`);
		} else {
			this.send(`${tag} OK ${copyUidCode}COPY completed`);
		}
	}

	private async expungeUids(uidSet: Set<number>, announce: boolean): Promise<void> {
		if (!this.selected || this.readOnly || !uidSet.size) return;
		const db = getDb(this.env);
		const isPermanentDeleteFolder = this.selected.kind === "role" && (this.selected.role === "trash" || this.selected.role === "junk");
		const expunged = this.snapshot.filter((item) => uidSet.has(item.uid)).sort((a, b) => b.seq - a.seq);

		for (const item of expunged) {
			if (isPermanentDeleteFolder) {
				await deleteMessageWithObjects(this.env, db, item.row.id, item.row.rawR2Key);
			} else {
				await db.update(messages).set({ status: "trash", folderId: null }).where(eq(messages.id, item.row.id));
			}
			uidSet.delete(item.uid);
			if (announce) this.send(`* ${item.seq} EXPUNGE`);
		}

		await this.syncSelectedSnapshot(false);
	}

	private async handleUidExpunge(tag: string, setStr: string): Promise<void> {
		const subset = new Set(this.selectMatching(setStr, true).filter((m) => this.deletedUids.has(m.uid)).map((m) => m.uid));
		await this.expungeUids(subset, true);
		this.send(`${tag} OK UID EXPUNGE completed`);
	}

	private async handleCreate(tag: string, rawName: string): Promise<void> {
		const decoded = decodeModifiedUtf7(rawName).trim().replace(/^\/+|\/+$/g, "");
		if (!decoded || decoded.startsWith("Shared/")) {
			this.send(`${tag} NO Cannot create this folder`);
			return;
		}
		if (SYSTEM_FOLDERS.some((f) => f.name.toLowerCase() === decoded.toLowerCase())) {
			this.send(`${tag} NO [ALREADYEXISTS] Folder already exists`);
			return;
		}
		const db = getDb(this.env);
		const id = newId("fld");
		await db.insert(folders).values({
			id,
			userId: this.auth!.auth.userId,
			mailboxId: this.auth!.primaryMailboxId,
			name: decoded.slice(0, 80),
		});
		this.send(`${tag} OK CREATE completed`);
	}

	private async handleDeleteFolder(tag: string, rawName: string): Promise<void> {
		const folder = await this.findFolder(rawName);
		if (!folder || folder.kind !== "folder" || !folder.folderId) {
			this.send(`${tag} NO Cannot delete system or missing folder`);
			return;
		}
		const db = getDb(this.env);
		await db.update(messages).set({ folderId: null }).where(eq(messages.folderId, folder.folderId));
		await db.delete(folders).where(eq(folders.id, folder.folderId));
		this.send(`${tag} OK DELETE completed`);
	}

	private async handleRenameFolder(tag: string, rawFrom: string, rawTo: string): Promise<void> {
		const folder = await this.findFolder(rawFrom);
		const toName = decodeModifiedUtf7(rawTo).trim().replace(/^\/+|\/+$/g, "");
		if (!folder || folder.kind !== "folder" || !folder.folderId || !toName) {
			this.send(`${tag} NO Cannot rename this folder`);
			return;
		}
		await getDb(this.env).update(folders).set({ name: toName.slice(0, 80) }).where(eq(folders.id, folder.folderId));
		this.send(`${tag} OK RENAME completed`);
	}

	private async handleAppend(tag: string, args: ImapToken[], literal?: Buffer): Promise<void> {
		if (!literal) {
			this.send(`${tag} BAD Missing message literal`);
			return;
		}
		const folderName = typeof args[0] === "string" ? args[0] : "";
		const folder = await this.findFolder(folderName);
		if (!folder) {
			this.send(`${tag} NO [TRYCREATE] Mailbox does not exist`);
			return;
		}

		let flagsToken: ImapToken | undefined;
		let dateToken: string | undefined;
		if (Array.isArray(args[1])) {
			flagsToken = args[1];
			dateToken = typeof args[2] === "string" ? args[2] : undefined;
		} else if (typeof args[1] === "string") {
			dateToken = args[1];
		}

		const parsedFlags = parseImapFlagsList(flagsToken);
		const internalDate = parseImapDate(dateToken);
		const parsed = await PostalMime.parse(literal);
		const messageId = newId("msg");
		const rawR2Key = `imap/${messageId}.eml`;
		await this.env.BUCKET.put(rawR2Key, literal, { httpMetadata: { contentType: "message/rfc822" } });

		const roleStatus = folder.kind === "role" ? targetStatusForRole(folder.role!) : "received";
		const direction = folder.role === "sent" ? "outbound" : "inbound";
		const formatAddrs = (list: Array<{ name?: string; address?: string }> | undefined) =>
			joinEmailAddressList((list ?? []).filter((e) => !!e.address).map((e) => (e.name ? `"${e.name.replace(/"/g, '\\"')}" <${e.address}>` : e.address!)));

		const messageIdHeader = parsed.headers.find((h) => h.key.toLowerCase() === "message-id")?.value?.trim() || null;
		const inReplyTo = parsed.headers.find((h) => h.key.toLowerCase() === "in-reply-to")?.value?.trim() || null;
		const references = parsed.headers.find((h) => h.key.toLowerCase() === "references")?.value?.trim() || null;

		const db = getDb(this.env);
		await db.insert(messages).values({
			id: messageId,
			userId: this.auth!.auth.userId,
			mailboxId: folder.mailboxId,
			direction,
			providerMessageId: messageIdHeader,
			folderId: folder.kind === "folder" ? folder.folderId! : null,
			fromAddr: parsed.from?.address ? (parsed.from.name ? `"${parsed.from.name.replace(/"/g, '\\"')}" <${parsed.from.address}>` : parsed.from.address) : this.auth!.loginAddress,
			toAddr: formatAddrs(parsed.to),
			ccAddr: parsed.cc?.length ? formatAddrs(parsed.cc) : null,
			subject: parsed.subject ?? "",
			snippet: buildSnippet(parsed.text ?? null, parsed.html ?? null),
			textBody: parsed.text ?? null,
			htmlBody: parsed.html ?? null,
			rawR2Key,
			status: parsedFlags.draft && folder.role === "drafts" ? "draft" : roleStatus,
			read: parsedFlags.read || direction === "outbound",
			starred: parsedFlags.starred,
			privateDraft: folder.role === "drafts",
			inReplyTo,
			references,
			createdAt: internalDate ?? new Date(),
		});

		const atts = (parsed.attachments ?? []).map((att) => {
			const content = att.content instanceof ArrayBuffer
				? att.content
				: typeof att.content === "string"
					? Buffer.from(att.content, att.encoding === "base64" ? "base64" : "utf8")
					: Buffer.from(att.content);
			return {
				filename: att.filename || "attachment",
				type: att.mimeType || "application/octet-stream",
				size: content.byteLength,
				content: content instanceof ArrayBuffer
					? content
					: content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength) as ArrayBuffer,
				disposition: (att.disposition === "inline" ? "inline" : "attachment") as "inline" | "attachment",
				contentId: att.contentId ? att.contentId.replace(/^<|>$/g, "") : undefined,
			};
		});
		if (atts.length) {
			await storeMessageAttachments(this.env, messageId, atts, { validate: false }).catch(() => undefined);
		}

		const assigned = await assignSingleMessageUid(this.env, folder.mailboxId, folder.key, messageId);
		if (this.selected?.key === folder.key) {
			await this.syncSelectedSnapshot(true);
		}
		this.send(`${tag} OK [APPENDUID ${assigned.uidValidity} ${assigned.uid}] APPEND completed`);
	}
}

function extractFieldList(section: string): string[] {
	const match = section.match(/\(([^)]*)\)/);
	if (!match) return [];
	return match[1].split(/\s+/).filter(Boolean);
}

function matchesSearchCriteria(
	item: SnapshotMessage,
	tokens: ImapToken[],
	deletedUids: Set<number>,
	all: SnapshotMessage[],
): boolean {
	let i = 0;
	const evalNext = (): boolean => {
		if (i >= tokens.length) return true;
		const token = tokens[i++];
		if (Array.isArray(token)) {
			return matchesSearchCriteria(item, token, deletedUids, all);
		}
		const key = token.toUpperCase();
		const nextStr = () => (i < tokens.length && typeof tokens[i] === "string" ? String(tokens[i++]) : "");
		switch (key) {
			case "ALL":
				return true;
			case "CHARSET":
				nextStr();
				return true;
			case "SEEN":
				return item.row.read || item.row.direction === "outbound";
			case "UNSEEN":
				return !item.row.read && item.row.direction !== "outbound";
			case "FLAGGED":
				return item.row.starred;
			case "UNFLAGGED":
				return !item.row.starred;
			case "DRAFT":
				return item.row.status === "draft";
			case "UNDRAFT":
				return item.row.status !== "draft";
			case "DELETED":
				return deletedUids.has(item.uid);
			case "UNDELETED":
				return !deletedUids.has(item.uid);
			case "RECENT":
			case "NEW":
			case "ANSWERED":
				return false;
			case "OLD":
			case "UNANSWERED":
				return true;
			case "NOT":
				return !evalNext();
			case "OR": {
				const a = evalNext();
				const b = evalNext();
				return a || b;
			}
			case "UID": {
				const set = nextStr();
				const max = all.length ? all[all.length - 1].uid : 0;
				return matchSequenceSet(set, item.uid, max);
			}
			case "FROM":
				return (item.row.fromAddr ?? "").toLowerCase().includes(nextStr().toLowerCase());
			case "TO":
				return (item.row.toAddr ?? "").toLowerCase().includes(nextStr().toLowerCase());
			case "CC":
				return (item.row.ccAddr ?? "").toLowerCase().includes(nextStr().toLowerCase());
			case "BCC":
				return (item.row.bccAddr ?? "").toLowerCase().includes(nextStr().toLowerCase());
			case "SUBJECT":
				return (item.row.subject ?? "").toLowerCase().includes(nextStr().toLowerCase());
			case "BODY": {
				const needle = nextStr().toLowerCase();
				return (item.row.textBody ?? "").toLowerCase().includes(needle) || (item.row.htmlBody ?? "").toLowerCase().includes(needle);
			}
			case "TEXT": {
				const needle = nextStr().toLowerCase();
				return (
					(item.row.subject ?? "").toLowerCase().includes(needle) ||
					(item.row.fromAddr ?? "").toLowerCase().includes(needle) ||
					(item.row.toAddr ?? "").toLowerCase().includes(needle) ||
					(item.row.textBody ?? "").toLowerCase().includes(needle) ||
					(item.row.htmlBody ?? "").toLowerCase().includes(needle)
				);
			}
			case "HEADER": {
				const name = nextStr().toLowerCase();
				const val = nextStr().toLowerCase();
				if (name === "message-id") return (item.row.providerMessageId ?? "").toLowerCase().includes(val);
				if (name === "subject") return (item.row.subject ?? "").toLowerCase().includes(val);
				if (name === "from") return (item.row.fromAddr ?? "").toLowerCase().includes(val);
				if (name === "to") return (item.row.toAddr ?? "").toLowerCase().includes(val);
				if (name === "cc") return (item.row.ccAddr ?? "").toLowerCase().includes(val);
				return false;
			}
			case "SINCE":
			case "SENTSINCE": {
				const d = parseImapDate(nextStr());
				return !d || item.row.createdAt.getTime() >= d.getTime();
			}
			case "BEFORE":
			case "SENTBEFORE": {
				const d = parseImapDate(nextStr());
				return !d || item.row.createdAt.getTime() < d.getTime();
			}
			case "ON":
			case "SENTON": {
				const d = parseImapDate(nextStr());
				if (!d) return true;
				return item.row.createdAt.toISOString().slice(0, 10) === d.toISOString().slice(0, 10);
			}
			case "LARGER": {
				const min = Number.parseInt(nextStr(), 10);
				return Number.isNaN(min) || estimateMessageSize(item.row) > min;
			}
			case "SMALLER": {
				const max = Number.parseInt(nextStr(), 10);
				return Number.isNaN(max) || estimateMessageSize(item.row) < max;
			}
			default:
				if (/^[\d,:.*]+$/.test(token)) {
					return matchSequenceSet(token, item.seq, all.length);
				}
				return true;
		}
	};

	while (i < tokens.length) {
		if (!evalNext()) return false;
	}
	return true;
}

/**
 * Start the IMAP4rev1 listener (default port 993 with implicit TLS).
 */
export function startImapListener(
	env: AppEnv,
	options: {
		port: number;
		host?: string;
		tls: MailTlsConfig | null;
	},
): Server | null {
	if (options.port <= 0) return null;
	const allowInsecure = process.env.MAIL_ALLOW_INSECURE_AUTH === "1";
	if (!options.tls && !allowInsecure) {
		console.warn(`IMAP :${options.port} disabled: no TLS certificate found (mount Caddy certs or set MAIL_TLS_CERT/MAIL_TLS_KEY).`);
		return null;
	}

	let active = 0;
	const handleSocket = (socket: Socket) => {
		if (active >= MAX_CONNECTIONS) {
			socket.write("* BYE Too many connections\r\n");
			socket.end();
			return;
		}
		active++;
		new ImapSession(socket, env, !!options.tls, () => {
			active = Math.max(0, active - 1);
		});
	};

	const server: Server = options.tls
		? createTlsServer(toTlsServerOptions(options.tls), handleSocket)
		: createServer(handleSocket);

	server.on("error", (error) => console.error(`IMAP (:${options.port}) error`, error));
	server.listen(options.port, options.host ?? "0.0.0.0", () => {
		console.log(`IMAP (${options.tls ? "TLS" : "PLAIN"}) listening on ${options.host ?? "0.0.0.0"}:${options.port}`);
	});
	return server;
}
