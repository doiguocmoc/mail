import { eq } from "drizzle-orm";
import PostalMime from "postal-mime";
import { SMTPServer, type SMTPServerSession } from "smtp-server";
import { getDb } from "@/db";
import { domains, mailboxes, messages } from "@/db/schema";
import { authenticateMailClient, type MailClientAuthResult } from "@/lib/auth/app-passwords";
import { getEmailAddress, getEmailAddressList } from "@/lib/email/address";
import { sendEmail } from "@/lib/email/send";
import { getMailboxDomainAddresses } from "@/lib/mailboxes/domain-addresses";
import { findVerifiedSendAs } from "@/lib/send-as/service";
import { toTlsServerOptions, type MailTlsConfig } from "./tls";

const MAX_CLIENTS = 100;
const MAX_CONNECTIONS_PER_IP = 20;
const SOCKET_TIMEOUT_MS = 120_000;

type SubmissionSessionMeta = {
	auth: MailClientAuthResult;
};

/** Remove any Bcc header before saving the raw `.eml` copy for IMAP clients. */
function stripBccHeader(raw: Buffer): Buffer {
	const text = raw.toString("latin1");
	const split = text.search(/\r?\n\r?\n/);
	const headerBlock = split >= 0 ? text.slice(0, split) : text;
	const body = split >= 0 ? text.slice(split) : "";
	const cleaned = headerBlock.replace(/^bcc[ \t]*:.*(?:\r?\n[ \t].*)*(?:\r?\n|$)/gim, "");
	return cleaned === headerBlock ? raw : Buffer.from(cleaned + body, "latin1");
}

function formatAddressList(list: Array<{ name?: string; address?: string }> | undefined): string[] {
	if (!list?.length) return [];
	return list
		.filter((entry) => !!entry.address)
		.map((entry) => (entry.name ? `"${entry.name.replace(/"/g, '\\"')}" <${entry.address}>` : entry.address!));
}

function headerToString(headers: Array<{ key: string; value: string }>, key: string): string | undefined {
	const found = headers.find((h) => h.key.toLowerCase() === key.toLowerCase());
	return found?.value?.trim() || undefined;
}

/** Resolve which accessible mailbox owns the requested `From` address. */
async function resolveSenderMailboxId(env: AppEnv, auth: MailClientAuthResult, fromAddress: string): Promise<string | null> {
	const target = getEmailAddress(fromAddress).toLowerCase();
	if (!target) return auth.primaryMailboxId;
	const db = getDb(env);

	for (const mailboxId of auth.accessibleMailboxIds) {
		const [box] = await db
			.select({
				id: mailboxes.id,
				localPart: mailboxes.localPart,
				domainId: mailboxes.domainId,
				useAllDomains: mailboxes.useAllDomains,
				hostname: domains.hostname,
			})
			.from(mailboxes)
			.innerJoin(domains, eq(mailboxes.domainId, domains.id))
			.where(eq(mailboxes.id, mailboxId))
			.limit(1);
		if (!box) continue;
		const permitted = await getMailboxDomainAddresses(db, box);
		if (permitted.includes(target)) return mailboxId;
	}

	const sendAs = await findVerifiedSendAs(env, auth.auth.userId, target);
	if (sendAs) return auth.primaryMailboxId;
	return null;
}

function createSubmissionServer(
	env: AppEnv,
	options: {
		port: number;
		host?: string;
		secure: boolean;
		maxSize: number;
		hostname?: string;
		tls: MailTlsConfig | null;
		allowInsecureAuth: boolean;
	},
): SMTPServer {
	const connectionsByIp = new Map<string, number>();
	const admittedSessions = new Set<string>();
	const sessionMeta = new Map<string, SubmissionSessionMeta>();

	const server = new SMTPServer({
		secure: options.secure,
		...(options.tls ? toTlsServerOptions(options.tls) : {}),
		name: options.hostname,
		banner: "LBK Mail Submission",
		size: options.maxSize,
		maxClients: MAX_CLIENTS,
		socketTimeout: SOCKET_TIMEOUT_MS,
		authOptional: false,
		authMethods: ["PLAIN", "LOGIN"],
		allowInsecureAuth: options.allowInsecureAuth,
		disabledCommands: !options.tls && !options.secure ? ["STARTTLS"] : [],
		onConnect(session, callback) {
			const ip = session.remoteAddress;
			const count = (connectionsByIp.get(ip) ?? 0) + 1;
			if (count > MAX_CONNECTIONS_PER_IP || admittedSessions.size >= MAX_CLIENTS) {
				callback(Object.assign(new Error("Too many connections"), { responseCode: 421 }));
				return;
			}
			admittedSessions.add(session.id);
			connectionsByIp.set(ip, count);
			callback();
		},
		onClose(session) {
			sessionMeta.delete(session.id);
			if (!admittedSessions.delete(session.id)) return;
			const ip = session.remoteAddress;
			const count = (connectionsByIp.get(ip) ?? 1) - 1;
			if (count <= 0) connectionsByIp.delete(ip);
			else connectionsByIp.set(ip, count);
		},
		onAuth(auth, session, callback) {
			const username = auth.username ?? "";
			const password = auth.password ?? "";
			authenticateMailClient(env, {
				username,
				password,
				protocol: "submission",
				clientIp: session.remoteAddress ?? null,
			}).then(
				(result) => {
					if (result === "throttled") {
						callback(Object.assign(new Error("Too many failed authentication attempts"), { responseCode: 454 }));
						return;
					}
					if (!result) {
						callback(Object.assign(new Error("Authentication failed"), { responseCode: 535 }));
						return;
					}
					sessionMeta.set(session.id, { auth: result });
					callback(null, { user: result.auth.userId });
				},
				(err) => {
					console.error("Submission auth error", err);
					callback(Object.assign(new Error("Temporary authentication failure"), { responseCode: 454 }));
				},
			);
		},
		onData(stream, session: SMTPServerSession, callback) {
			const chunks: Buffer[] = [];
			let received = 0;
			stream.on("data", (chunk: Buffer) => {
				received += chunk.length;
				if (received <= options.maxSize) chunks.push(chunk);
				else chunks.length = 0;
			});
			stream.on("end", async () => {
				if (stream.sizeExceeded) {
					callback(Object.assign(new Error("Message exceeds size limit"), { responseCode: 552 }));
					return;
				}
				const meta = sessionMeta.get(session.id);
				if (!meta) {
					callback(Object.assign(new Error("Authentication required"), { responseCode: 530 }));
					return;
				}
				try {
					const raw = Buffer.concat(chunks);
					const parsed = await PostalMime.parse(raw);

					const envelopeFrom = session.envelope.mailFrom ? session.envelope.mailFrom.address : "";
					const headerFrom = parsed.from?.address ? parsed.from.address : "";
					const effectiveFrom = envelopeFrom || headerFrom || meta.auth.loginAddress;
					const mailboxId = await resolveSenderMailboxId(env, meta.auth, effectiveFrom);
					if (!mailboxId) {
						callback(Object.assign(new Error("Sender address not permitted for this app password"), { responseCode: 553 }));
						return;
					}

					const toList = formatAddressList(parsed.to);
					const ccList = formatAddressList(parsed.cc);
					const headerRecipients = new Set([
						...getEmailAddressList(toList.join(", ")),
						...getEmailAddressList(ccList.join(", ")),
					]);
					// Recipients in SMTP envelope but absent from To/Cc headers are BCC.
					const bccList: string[] = [];
					const finalTo = [...toList];
					for (const rcpt of session.envelope.rcptTo) {
						const addr = rcpt.address.toLowerCase();
						if (!headerRecipients.has(addr)) {
							if (finalTo.length === 0) finalTo.push(rcpt.address);
							else bccList.push(rcpt.address);
						}
					}
					if (!finalTo.length && ccList.length) finalTo.push(...ccList);
					if (!finalTo.length) {
						callback(Object.assign(new Error("At least one recipient is required"), { responseCode: 554 }));
						return;
					}

					const attachments = (parsed.attachments ?? []).map((att) => {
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

					const replyToHeader = headerToString(parsed.headers, "reply-to");
					const messageIdHeader = headerToString(parsed.headers, "message-id");
					const extraHeaders: Record<string, string> = {};
					if (replyToHeader) extraHeaders["Reply-To"] = replyToHeader;
					if (messageIdHeader) extraHeaders["Message-ID"] = messageIdHeader;

					const sent = await sendEmail(env, {
						userId: meta.auth.auth.userId,
						mailboxId,
						from: parsed.from?.name ? `"${parsed.from.name.replace(/"/g, '\\"')}" <${effectiveFrom}>` : effectiveFrom,
						to: finalTo,
						cc: ccList.length ? ccList : undefined,
						bcc: bccList.length ? bccList : undefined,
						subject: parsed.subject ?? "",
						text: parsed.text || undefined,
						html: parsed.html || undefined,
						inReplyTo: headerToString(parsed.headers, "in-reply-to") ?? null,
						references: headerToString(parsed.headers, "references") ?? null,
						headers: Object.keys(extraHeaders).length ? extraHeaders : undefined,
						attachments: attachments.length ? attachments : undefined,
					});

					// Persist the exact raw RFC 5322 copy (without Bcc) so IMAP FETCH returns faithful bytes.
					const cleanRaw = stripBccHeader(raw);
					const rawR2Key = `outbound/${sent.messageId}.eml`;
					await env.BUCKET.put(rawR2Key, cleanRaw, { httpMetadata: { contentType: "message/rfc822" } }).catch(() => undefined);
					await getDb(env).update(messages).set({ rawR2Key }).where(eq(messages.id, sent.messageId)).catch(() => undefined);

					callback();
				} catch (error) {
					const message = error instanceof Error ? error.message : "Failed to submit message";
					console.error("SMTP Submission failed", error);
					callback(Object.assign(new Error(message), { responseCode: 550 }));
				}
			});
		},
	});

	server.on("error", (error) => console.error(`SMTP Submission (:${options.port}) error`, error));
	server.listen(options.port, options.host ?? "0.0.0.0", () => {
		const mode = options.secure ? "SMTPS" : options.tls ? "STARTTLS" : "PLAIN";
		console.log(`SMTP Submission (${mode}) listening on ${options.host ?? "0.0.0.0"}:${options.port}`);
	});
	return server;
}

/**
 * Start SMTP Submission listeners on 587 (STARTTLS) and 465 (SMTPS).
 * Both refuse plain-text AUTH without TLS unless `MAIL_ALLOW_INSECURE_AUTH=1`.
 */
export function startSubmissionListeners(
	env: AppEnv,
	options: {
		submissionPort: number;
		smtpsPort: number;
		host?: string;
		maxSize: number;
		hostname?: string;
		tls: MailTlsConfig | null;
	},
): SMTPServer[] {
	const servers: SMTPServer[] = [];
	const allowInsecureAuth = process.env.MAIL_ALLOW_INSECURE_AUTH === "1";

	if (options.submissionPort > 0) {
		if (!options.tls && !allowInsecureAuth) {
			console.warn(`SMTP Submission :${options.submissionPort} disabled: no TLS certificate found (mount Caddy certs or set MAIL_TLS_CERT/MAIL_TLS_KEY).`);
		} else {
			servers.push(createSubmissionServer(env, {
				port: options.submissionPort,
				host: options.host,
				secure: false,
				maxSize: options.maxSize,
				hostname: options.hostname,
				tls: options.tls,
				allowInsecureAuth,
			}));
		}
	}

	if (options.smtpsPort > 0) {
		if (!options.tls) {
			console.warn(`SMTPS :${options.smtpsPort} disabled: implicit TLS requires a certificate.`);
		} else {
			servers.push(createSubmissionServer(env, {
				port: options.smtpsPort,
				host: options.host,
				secure: true,
				maxSize: options.maxSize,
				hostname: options.hostname,
				tls: options.tls,
				allowInsecureAuth: false,
			}));
		}
	}

	return servers;
}
