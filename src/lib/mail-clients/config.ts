export type MailClientServerConfig = {
	imapEnabled: boolean;
	submissionEnabled: boolean;
	imapHost: string;
	imapPort: number;
	imapSecurity: "ssl";
	smtpHost: string;
	smtpPort: number;
	smtpSecurity: "starttls";
	smtpsPort: number;
	smtpsSecurity: "ssl";
};

function parsePort(raw: string | undefined, fallback: number): number {
	if (raw === undefined || raw.trim() === "") return fallback;
	const parsed = Number(raw);
	if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) return fallback;
	return parsed;
}

function hostnameFromUrl(raw: string | undefined): string | null {
	if (!raw) return null;
	try {
		return new URL(raw).hostname || null;
	} catch {
		return null;
	}
}

/** Normalize a configured mail hostname (e.g. `mail.example.com`). */
export function resolveMailClientHost(requestOrOrigin?: Request | string | null): string {
	const fromEnv = process.env.MAIL_HOSTNAME?.trim().replace(/\.$/, "");
	if (fromEnv && fromEnv !== "mail.local.test") return fromEnv;
	const fromAppUrl = hostnameFromUrl(process.env.APP_URL?.trim());
	if (fromAppUrl) return fromAppUrl;
	if (typeof requestOrOrigin === "string") {
		const fromArg = hostnameFromUrl(requestOrOrigin);
		if (fromArg) return fromArg;
	} else if (requestOrOrigin) {
		const hostHeader = requestOrOrigin.headers.get("host")?.split(":")[0]?.trim();
		if (hostHeader) return hostHeader;
		const fromReq = hostnameFromUrl(requestOrOrigin.url);
		if (fromReq) return fromReq;
	}
	return "mail.localhost";
}

export function resolveMailClientServerConfig(requestOrOrigin?: Request | string | null): MailClientServerConfig {
	const host = resolveMailClientHost(requestOrOrigin);
	const imapPort = parsePort(process.env.IMAP_PORT, 993);
	const submissionPort = parsePort(process.env.SUBMISSION_PORT, 587);
	const smtpsPort = parsePort(process.env.SMTPS_PORT, 465);
	return {
		imapEnabled: imapPort > 0,
		submissionEnabled: submissionPort > 0 || smtpsPort > 0,
		imapHost: host,
		imapPort: imapPort > 0 ? imapPort : 993,
		imapSecurity: "ssl",
		smtpHost: host,
		smtpPort: submissionPort > 0 ? submissionPort : 587,
		smtpSecurity: "starttls",
		smtpsPort: smtpsPort > 0 ? smtpsPort : 465,
		smtpsSecurity: "ssl",
	};
}

/** Available mail-client app password scopes on this server (`imap`, `submission`). */
export function enabledMailClientScopes(): Array<"imap" | "submission"> {
	const cfg = resolveMailClientServerConfig();
	const scopes: Array<"imap" | "submission"> = [];
	if (cfg.imapEnabled) scopes.push("imap");
	if (cfg.submissionEnabled) scopes.push("submission");
	return scopes;
}
