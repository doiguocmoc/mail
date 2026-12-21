/**
 * Pure RFC 3501 / RFC 2060 protocol helpers for IMAP4rev1:
 * - Modified UTF-7 folder name encoding/decoding (supports Vietnamese names!)
 * - Command line tokenizer (atoms, quoted strings, parenthesized lists, literals)
 * - Sequence set matcher (supports `1`, `1:5`, `5:*`, `1,3,7:*`)
 * - Fetch item parser (supports partial `<offset.length>`, `HEADER.FIELDS`, `.PEEK`)
 * - RFC 3501 `ENVELOPE`, `BODYSTRUCTURE`, `INTERNALDATE`, and header slicing
 */

// ---------------------------------------------------------------------------
// Modified UTF-7 (RFC 3501 §5.1.3) for mailbox names
// ---------------------------------------------------------------------------

export function encodeModifiedUtf7(input: string): string {
	let out = "";
	let buffer = "";
	const flush = () => {
		if (!buffer) return;
		const utf16be = Buffer.alloc(buffer.length * 2);
		for (let i = 0; i < buffer.length; i++) {
			utf16be.writeUInt16BE(buffer.charCodeAt(i), i * 2);
		}
		const b64 = utf16be.toString("base64").replace(/=+$/g, "").replace(/\//g, ",");
		out += `&${b64}-`;
		buffer = "";
	};
	for (const ch of input) {
		const code = ch.charCodeAt(0);
		if (code >= 0x20 && code <= 0x7e) {
			flush();
			out += ch === "&" ? "&-" : ch;
		} else {
			buffer += ch;
		}
	}
	flush();
	return out;
}

export function decodeModifiedUtf7(input: string): string {
	return input.replace(/&([A-Za-z0-9+,]*)-/g, (_match, encoded: string) => {
		if (!encoded) return "&";
		const standard = encoded.replace(/,/g, "/");
		const padded = standard + "=".repeat((4 - (standard.length % 4)) % 4);
		const buf = Buffer.from(padded, "base64");
		let str = "";
		for (let i = 0; i + 1 < buf.length; i += 2) {
			str += String.fromCharCode(buf.readUInt16BE(i));
		}
		return str;
	});
}

// ---------------------------------------------------------------------------
// IMAP formatting helpers
// ---------------------------------------------------------------------------

export function imapQuote(value: string): string {
	return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]/g, " ")}"`;
}

export function imapNstring(value: string | null | undefined): string {
	if (value === null || value === undefined) return "NIL";
	if (/[\r\n]/.test(value) || Buffer.byteLength(value, "utf8") > 512) {
		const len = Buffer.byteLength(value, "utf8");
		return `{${len}}\r\n${value}`;
	}
	return imapQuote(value);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatInternalDate(date: Date): string {
	const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
	const day = String(d.getUTCDate()).padStart(2, " ");
	const mon = MONTHS[d.getUTCMonth()];
	const year = d.getUTCFullYear();
	const hh = String(d.getUTCHours()).padStart(2, "0");
	const mm = String(d.getUTCMinutes()).padStart(2, "0");
	const ss = String(d.getUTCSeconds()).padStart(2, "0");
	return `"${day}-${mon}-${year} ${hh}:${mm}:${ss} +0000"`;
}

// ---------------------------------------------------------------------------
// IMAP tokenizer
// ---------------------------------------------------------------------------

export type ImapToken = string | ImapToken[];

export function tokenizeImapArgs(input: string): ImapToken[] {
	let i = 0;
	const len = input.length;

	const skipSpaces = () => {
		while (i < len && (input[i] === " " || input[i] === "\t")) i++;
	};

	const readQuoted = (): string => {
		i++; // opening "
		let out = "";
		while (i < len) {
			const ch = input[i++];
			if (ch === "\\" && i < len) out += input[i++];
			else if (ch === '"') break;
			else out += ch;
		}
		return out;
	};

	const readAtom = (): string => {
		let out = "";
		while (i < len) {
			const ch = input[i];
			if (ch === " " || ch === "\t" || ch === ")" || ch === "(") break;
			// Handle bracketed section tokens like BODY.PEEK[HEADER.FIELDS (FROM TO)]<0.100> as one string.
			if (ch === "[") {
				let depth = 0;
				while (i < len) {
					const inner = input[i++];
					out += inner;
					if (inner === "[") depth++;
					else if (inner === "]") {
						depth--;
						if (depth === 0) break;
					}
				}
				continue;
			}
			out += ch;
			i++;
		}
		return out;
	};

	const readList = (): ImapToken[] => {
		i++; // opening (
		const items: ImapToken[] = [];
		while (i < len) {
			skipSpaces();
			if (i >= len || input[i] === ")") {
				i++;
				break;
			}
			items.push(readOne());
		}
		return items;
	};

	const readOne = (): ImapToken => {
		skipSpaces();
		if (input[i] === '"') return readQuoted();
		if (input[i] === "(") return readList();
		return readAtom();
	};

	const result: ImapToken[] = [];
	while (i < len) {
		skipSpaces();
		if (i >= len) break;
		result.push(readOne());
	}
	return result;
}

// ---------------------------------------------------------------------------
// Sequence sets (RFC 3501 §9 `sequence-set`)
// ---------------------------------------------------------------------------

export function matchSequenceSet(setStr: string, value: number, maxValue: number): boolean {
	if (!setStr || maxValue <= 0) return false;
	const parts = setStr.split(",");
	for (const raw of parts) {
		const part = raw.trim();
		if (!part) continue;
		const colon = part.indexOf(":");
		if (colon < 0) {
			const num = part === "*" ? maxValue : Number.parseInt(part, 10);
			if (num === value) return true;
		} else {
			const aRaw = part.slice(0, colon);
			const bRaw = part.slice(colon + 1);
			const a = aRaw === "*" ? maxValue : Number.parseInt(aRaw, 10);
			const b = bRaw === "*" ? maxValue : Number.parseInt(bRaw, 10);
			if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
			const lo = Math.min(a, b);
			const hi = Math.max(a, b);
			if (value >= lo && value <= hi) return true;
		}
	}
	return false;
}

// ---------------------------------------------------------------------------
// Header slicing & RFC 3501 ENVELOPE / BODYSTRUCTURE
// ---------------------------------------------------------------------------

export function splitRawHeadersAndBody(raw: Buffer): { headerText: string; bodyBuf: Buffer } {
	const crlfcrlf = raw.indexOf("\r\n\r\n");
	if (crlfcrlf >= 0) {
		return {
			headerText: raw.subarray(0, crlfcrlf + 2).toString("utf8"),
			bodyBuf: raw.subarray(crlfcrlf + 4),
		};
	}
	const lflf = raw.indexOf("\n\n");
	if (lflf >= 0) {
		return {
			headerText: raw.subarray(0, lflf + 1).toString("utf8").replace(/\r?\n/g, "\r\n"),
			bodyBuf: raw.subarray(lflf + 2),
		};
	}
	return {
		headerText: raw.toString("utf8"),
		bodyBuf: Buffer.alloc(0),
	};
}

export function filterHeaderLines(headerText: string, fields: string[], exclude: boolean): Buffer {
	const wanted = new Set(fields.map((f) => f.trim().toLowerCase()).filter(Boolean));
	const rawLines = headerText.split(/\r?\n/);
	const unfolded: Array<{ name: string; raw: string }> = [];
	for (const line of rawLines) {
		if (!line) continue;
		if ((line.startsWith(" ") || line.startsWith("\t")) && unfolded.length > 0) {
			unfolded[unfolded.length - 1].raw += `\r\n${line}`;
		} else {
			const colon = line.indexOf(":");
			if (colon > 0) {
				unfolded.push({ name: line.slice(0, colon).trim().toLowerCase(), raw: line });
			}
		}
	}
	const kept = unfolded.filter((entry) => (exclude ? !wanted.has(entry.name) : wanted.has(entry.name)));
	const joined = kept.map((entry) => entry.raw).join("\r\n");
	return Buffer.from(joined ? `${joined}\r\n\r\n` : "\r\n", "utf8");
}

function encodeImapAddressList(raw: string | null | undefined): string {
	if (!raw?.trim()) return "NIL";
	const items = raw
		.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
		.map((s) => s.trim())
		.filter(Boolean);
	if (!items.length) return "NIL";
	const tuples = items.map((item) => {
		const angle = item.match(/^(.*?)<([^>]+)>$/);
		const name = angle ? angle[1].trim().replace(/^"|"$/g, "") : "";
		const email = (angle ? angle[2] : item).trim();
		const at = email.lastIndexOf("@");
		const mailbox = at >= 0 ? email.slice(0, at) : email;
		const host = at >= 0 ? email.slice(at + 1) : "";
		return `(${name ? imapQuote(name) : "NIL"} NIL ${imapQuote(mailbox)} ${imapQuote(host)})`;
	});
	return `(${tuples.join(" ")})`;
}

export function buildEnvelope(row: {
	createdAt: Date;
	subject: string | null;
	fromAddr: string;
	toAddr: string;
	ccAddr: string | null;
	bccAddr: string | null;
	replyTo: string | null;
	inReplyTo: string | null;
	providerMessageId: string | null;
}): string {
	const date = imapQuote(row.createdAt.toUTCString());
	const subject = row.subject ? imapQuote(row.subject) : "NIL";
	const from = encodeImapAddressList(row.fromAddr);
	const sender = from;
	const replyTo = row.replyTo ? encodeImapAddressList(row.replyTo) : from;
	const to = encodeImapAddressList(row.toAddr);
	const cc = encodeImapAddressList(row.ccAddr);
	const bcc = encodeImapAddressList(row.bccAddr);
	const inReplyTo = row.inReplyTo ? imapQuote(row.inReplyTo.startsWith("<") ? row.inReplyTo : `<${row.inReplyTo}>`) : "NIL";
	const msgId = row.providerMessageId
		? imapQuote(row.providerMessageId.startsWith("<") ? row.providerMessageId : `<${row.providerMessageId}>`)
		: "NIL";
	return `(${date} ${subject} ${from} ${sender} ${replyTo} ${to} ${cc} ${bcc} ${inReplyTo} ${msgId})`;
}

function escapeParam(value: string): string {
	return imapQuote(value.replace(/[\r\n]/g, " "));
}

/**
 * Build a valid RFC 3501 `BODY` / `BODYSTRUCTURE` expression from stored
 * text/html bodies and attachment metadata. Clients rely on this to display
 * attachment icons and fetch individual parts cleanly.
 */
export function buildBodyStructure(
	row: { textBody: string | null; htmlBody: string | null },
	attachments: Array<{ filename: string; contentType: string; size: number; disposition: string | null; contentId: string | null }>,
	extended: boolean,
): string {
	const textBytes = Buffer.byteLength(row.textBody ?? "", "utf8");
	const htmlBytes = Buffer.byteLength(row.htmlBody ?? "", "utf8");
	const textLines = (row.textBody ?? "").split(/\r?\n/).length;
	const htmlLines = (row.htmlBody ?? "").split(/\r?\n/).length;

	const textPart = `("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "8BIT" ${textBytes} ${textLines}${extended ? " NIL NIL NIL NIL" : ""})`;
	const htmlPart = `("TEXT" "HTML" ("CHARSET" "UTF-8") NIL NIL "8BIT" ${htmlBytes} ${htmlLines}${extended ? " NIL NIL NIL NIL" : ""})`;

	let bodyPart: string;
	if (row.textBody && row.htmlBody) {
		bodyPart = `(${textPart}${htmlPart} "ALTERNATIVE"${extended ? ' ("BOUNDARY" "lbk-alt") NIL NIL NIL' : ""})`;
	} else if (row.htmlBody) {
		bodyPart = htmlPart;
	} else {
		bodyPart = textPart;
	}

	if (!attachments.length) return bodyPart;

	const attParts = attachments.map((att) => {
		const mime = (att.contentType || "application/octet-stream").split("/");
		const type = (mime[0] || "application").toUpperCase();
		const subtype = (mime[1] || "octet-stream").split(";")[0].trim().toUpperCase();
		const filename = att.filename || "attachment";
		const cid = att.contentId ? imapQuote(att.contentId.startsWith("<") ? att.contentId : `<${att.contentId}>`) : "NIL";
		const disp = att.disposition === "inline" ? "INLINE" : "ATTACHMENT";
		const params = `("NAME" ${escapeParam(filename)})`;
		const ext = extended ? ` NIL ("${disp}" ("FILENAME" ${escapeParam(filename)})) NIL NIL` : "";
		return `("${type}" "${subtype}" ${params} ${cid} NIL "BASE64" ${att.size}${ext})`;
	});

	return `(${bodyPart}${attParts.join("")} "MIXED"${extended ? ' ("BOUNDARY" "lbk-mix") NIL NIL NIL' : ""})`;
}

// ---------------------------------------------------------------------------
// Fetch section parser
// ---------------------------------------------------------------------------

export type ParsedFetchSection = {
	rawToken: string;
	peek: boolean;
	section: string;
	partialStart: number | null;
	partialLength: number | null;
};

export function parseBodyFetchToken(token: string): ParsedFetchSection | null {
	const match = token.match(/^(BODY(?:\.PEEK)?|RFC822(?:\.HEADER|\.TEXT)?)(?:\[([^\]]*)\])?(?:<(\d+)\.(\d+)>)?$/i);
	if (!match) return null;
	const name = match[1].toUpperCase();
	if (name === "RFC822") {
		return { rawToken: "RFC822", peek: false, section: "", partialStart: null, partialLength: null };
	}
	if (name === "RFC822.HEADER") {
		return { rawToken: "RFC822.HEADER", peek: true, section: "HEADER", partialStart: null, partialLength: null };
	}
	if (name === "RFC822.TEXT") {
		return { rawToken: "RFC822.TEXT", peek: false, section: "TEXT", partialStart: null, partialLength: null };
	}
	const peek = name === "BODY.PEEK";
	const section = (match[2] ?? "").trim();
	const partialStart = match[3] !== undefined ? Number.parseInt(match[3], 10) : null;
	const partialLength = match[4] !== undefined ? Number.parseInt(match[4], 10) : null;
	const canonicalLabel = `BODY[${section}]${partialStart !== null ? `<${partialStart}>` : ""}`;
	return { rawToken: canonicalLabel, peek, section, partialStart, partialLength };
}

/** Expand IMAP FETCH macro tokens (`FAST`, `ALL`, `FULL`). */
export function expandFetchItems(tokens: ImapToken[]): string[] {
	const out: string[] = [];
	const flatten = (item: ImapToken) => {
		if (Array.isArray(item)) {
			for (const sub of item) flatten(sub);
			return;
		}
		const upper = item.toUpperCase();
		if (upper === "FAST") out.push("FLAGS", "INTERNALDATE", "RFC822.SIZE");
		else if (upper === "ALL") out.push("FLAGS", "INTERNALDATE", "RFC822.SIZE", "ENVELOPE");
		else if (upper === "FULL") out.push("FLAGS", "INTERNALDATE", "RFC822.SIZE", "ENVELOPE", "BODY");
		else out.push(item);
	};
	for (const token of tokens) flatten(token);
	return out;
}

/** Normalize CRLF line endings as required by RFC 3501 / RFC 5322. */
export function ensureCrlf(buf: Buffer): Buffer {
	const str = buf.toString("latin1");
	const normalized = str.replace(/\r?\n/g, "\r\n");
	return normalized.length === str.length ? buf : Buffer.from(normalized, "latin1");
}

/**
 * Parse IMAP `APPEND` flags list (e.g. `(\\Seen \\Flagged)`).
 */
export function parseImapFlagsList(token: ImapToken | undefined): { read: boolean; starred: boolean; draft: boolean } {
	const flags = new Set<string>();
	if (Array.isArray(token)) {
		for (const item of token) {
			if (typeof item === "string") flags.add(item.toLowerCase());
		}
	}
	return {
		read: flags.has("\\seen"),
		starred: flags.has("\\flagged"),
		draft: flags.has("\\draft"),
	};
}

/** Parse IMAP internal date string `"dd-MMM-yyyy HH:mm:ss ±HHMM"`. */
export function parseImapDate(value: string | undefined): Date | null {
	if (!value) return null;
	const parsed = new Date(value.trim());
	return Number.isNaN(parsed.getTime()) ? null : parsed;
}
