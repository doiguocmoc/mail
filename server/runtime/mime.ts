import { eq } from "drizzle-orm";
import MailComposer from "nodemailer/lib/mail-composer";
import { getDb } from "@/db";
import { messageAttachments, messages } from "@/db/schema";

type MessageRow = typeof messages.$inferSelect;

/**
 * Load the raw RFC 5322 bytes for a stored message. Uses `rawR2Key` verbatim
 * when present (inbound mail, appended drafts, newly submitted messages);
 * otherwise composes a full MIME message (including HTML, plain text, inline
 * CID parts, and file attachments) via `nodemailer/lib/mail-composer` so
 * Outlook/Thunderbird/Apple Mail always receive valid RFC 5322 data.
 */
export async function loadMessageRawMime(env: AppEnv, row: MessageRow): Promise<Buffer> {
	if (row.rawR2Key) {
		try {
			const obj = await env.BUCKET.get(row.rawR2Key);
			if (obj) {
				const buf = Buffer.from(await obj.arrayBuffer());
				if (buf.length > 0) return buf;
			}
		} catch {
			// Fall through to synthesized MIME if raw blob is unavailable.
		}
	}

	const db = getDb(env);
	const attachments = await db
		.select()
		.from(messageAttachments)
		.where(eq(messageAttachments.messageId, row.id));

	const composerAttachments: Array<{
		filename: string;
		contentType: string;
		content: Buffer;
		contentDisposition?: "inline" | "attachment";
		cid?: string;
	}> = [];

	for (const att of attachments) {
		if (att.trashedAt) continue;
		const obj = await env.BUCKET.get(att.r2Key).catch(() => null);
		if (!obj) continue;
		const content = Buffer.from(await obj.arrayBuffer());
		composerAttachments.push({
			filename: att.filename || "attachment",
			contentType: att.contentType || "application/octet-stream",
			content,
			contentDisposition: att.disposition === "inline" ? "inline" : "attachment",
			...(att.contentId ? { cid: att.contentId.replace(/^<|>$/g, "") } : {}),
		});
	}

	const headers: Record<string, string> = {};
	if (row.providerMessageId) {
		const id = row.providerMessageId.trim();
		headers["Message-ID"] = id.startsWith("<") ? id : `<${id}>`;
	}
	if (row.inReplyTo) {
		const id = row.inReplyTo.trim();
		headers["In-Reply-To"] = id.startsWith("<") ? id : `<${id}>`;
	}
	if (row.references) {
		headers["References"] = row.references.trim();
	}

	const composer = new MailComposer({
		from: row.fromAddr || undefined,
		to: row.toAddr || undefined,
		cc: row.ccAddr || undefined,
		replyTo: row.replyTo || undefined,
		subject: row.subject ?? "",
		date: row.createdAt,
		text: row.textBody ?? (!row.htmlBody ? "" : undefined),
		html: row.htmlBody ?? undefined,
		headers,
		attachments: composerAttachments,
	});

	return composer.compile().build();
}

/** Estimate RFC 822 message size without reading blob bytes when possible. */
export function estimateMessageSize(row: Pick<MessageRow, "textBody" | "htmlBody" | "subject" | "fromAddr" | "toAddr" | "ccAddr">, attachmentBytes = 0): number {
	const headerEstimate = 256 + (row.subject?.length ?? 0) + (row.fromAddr?.length ?? 0) + (row.toAddr?.length ?? 0) + (row.ccAddr?.length ?? 0);
	const bodyEstimate = Buffer.byteLength(row.textBody ?? "", "utf8") + Buffer.byteLength(row.htmlBody ?? "", "utf8");
	return Math.max(128, headerEstimate + bodyEstimate + attachmentBytes);
}
