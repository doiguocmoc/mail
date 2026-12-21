import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { getEmailAddress } from "@/lib/email/address";

type Builder = {
	from: string | { name?: string; email: string };
	to: string | string[];
	cc?: string | string[];
	bcc?: string | string[];
	replyTo?: string | { name?: string; email: string };
	subject: string;
	headers?: Record<string, string>;
	text?: string;
	html?: string;
	attachments?: Array<{ filename: string; type: string; content: ArrayBuffer | ArrayBufferView | string; disposition?: string; contentId?: string }>;
};

export type MailerConfig =
	| { kind: "smtp"; url: string }
	| { kind: "none" };

function addressString(value: string | { name?: string; email: string }): string {
	if (typeof value === "string") return value;
	return value.name ? `"${value.name.replace(/"/g, '\\"')}" <${value.email}>` : value.email;
}

function messageIdFor(from: Builder["from"]): string {
	const domain = getEmailAddress(addressString(from)).split("@")[1] || "lbkmail.local";
	return `<${crypto.randomUUID()}@${domain}>`;
}

/**
 * Outbound mail delivery over SMTP (any provider, or your own MTA).
 */
export class Mailer {
	private transporter: Transporter | null = null;

	constructor(private config: MailerConfig) {
		this.reconfigure(config);
	}

	/** Replace the active outbound SMTP transport in place (used by Admin -> SMTP). */
	reconfigure(config: MailerConfig): void {
		this.config = config;
		if (config.kind === "smtp") {
			// Self-signed relays are common on private networks; opt in explicitly.
			const rejectUnauthorized = process.env.SMTP_TLS_REJECT_UNAUTHORIZED !== "false";
			this.transporter = nodemailer.createTransport({ url: config.url, tls: { rejectUnauthorized } });
		} else {
			this.transporter = null;
		}
	}

	get kind() {
		return this.config.kind;
	}

	get configured() {
		return this.config.kind !== "none";
	}

	async send(message: Builder): Promise<{ messageId: string }> {
		const messageId = message.headers?.["Message-ID"] ?? messageIdFor(message.from);
		const headers = Object.fromEntries(Object.entries(message.headers ?? {}).filter(([key]) => key.toLowerCase() !== "message-id"));

		if (this.config.kind === "smtp" && this.transporter) {
			await this.transporter.sendMail({
				from: addressString(message.from),
				to: message.to,
				cc: message.cc,
				bcc: message.bcc,
				replyTo: message.replyTo ? addressString(message.replyTo) : undefined,
				subject: message.subject,
				text: message.text,
				html: message.html,
				headers,
				messageId,
				attachments: (message.attachments ?? []).map((attachment) => ({
					filename: attachment.filename,
					contentType: attachment.type,
					content: toBuffer(attachment.content),
					contentDisposition: attachment.disposition === "inline" ? "inline" : "attachment",
					cid: attachment.contentId ?? undefined,
				})),
			});
			return { messageId };
		}

		throw new Error("Outbound mail is not configured. Set SMTP_URL or configure an SMTP provider.");
	}

	/** Relay a raw RFC 5322 message unchanged, for forwarding rules. SMTP only. */
	async sendRaw(envelopeFrom: string, to: string, raw: Buffer): Promise<boolean> {
		if (!this.transporter) return false;
		await this.transporter.sendMail({ envelope: { from: envelopeFrom, to }, raw });
		return true;
	}
}

function toBuffer(content: ArrayBuffer | ArrayBufferView | string): Buffer {
	if (typeof content === "string") return Buffer.from(content);
	if (content instanceof ArrayBuffer) return Buffer.from(new Uint8Array(content));
	return Buffer.from(content.buffer, content.byteOffset, content.byteLength);
}

/** Configure outbound SMTP when SMTP_URL is set. */
export function mailerConfigFromEnv(): MailerConfig {
	const read = (name: string) => process.env[name]?.trim() || undefined;
	const smtp = read("SMTP_URL");
	if (smtp) return { kind: "smtp", url: smtp };
	return { kind: "none" };
}

export function openMailer(config: MailerConfig): SendEmail & Mailer {
	return new Mailer(config) as unknown as SendEmail & Mailer;
}
