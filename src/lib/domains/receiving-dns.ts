import { queryDns } from "@/lib/dns-query";
import { isInboundSmtpMx, isResendInboundMx } from "@/lib/domains/mx-targets";
import type { DnsRecord, DomainRow } from "@/lib/domains/types";

export { isInboundSmtpMx, isResendInboundMx };

/** Thrown when other mail servers' MX records would shadow the one being added. */
export class MxConflictError extends Error {
	readonly code = "MX_CONFLICT";
	constructor(
		readonly records: { content: string; priority: number }[],
		message = "This domain has MX records for another mail service. Replace them to receive mail here.",
	) {
		super(message);
	}
}

const same = (a: string, b: string) => a.trim().toLowerCase().replace(/\.$/, "") === b.trim().toLowerCase().replace(/\.$/, "");

export async function listDomainMx(_env: AppEnv, _domain: DomainRow): Promise<DnsRecord[]> {
	return [];
}

async function hasPublicMx(hostname: string, matches: (target: string) => boolean): Promise<boolean | null> {
	try {
		const answers = await queryDns(hostname, "MX");
		return answers.some((answer) => matches(answer.replace(/^\d+\s+/, "")));
	} catch {
		return null;
	}
}

/** Whether an MX record for `content` is published in public DNS; null when it cannot be checked. */
export async function hasMx(env: AppEnv, domain: DomainRow, content: string): Promise<boolean | null> {
	return hasMxMatching(env, domain, (target) => same(target, content));
}

/** Whether any MX matching `matches` is published in public DNS. */
export async function hasMxMatching(_env: AppEnv, domain: DomainRow, matches: (target: string) => boolean): Promise<boolean | null> {
	return hasPublicMx(domain.hostname, matches);
}

export async function publishMx(
	_env: AppEnv,
	_domain: DomainRow,
	_content: string,
	_options: { replace: boolean; priority?: number },
): Promise<DnsRecord[]> {
	return [];
}

export async function removeMx(_env: AppEnv, _domain: DomainRow, _matches: (content: string) => boolean): Promise<void> {}

/**
 * Whether public DNS sends this domain's mail to its receiving service; null when it cannot be checked.
 */
export async function isInboundMxPublished(domain: Pick<DomainRow, "hostname" | "receivingProvider" | "zoneId">): Promise<boolean | null> {
	const mailHost = process.env.MAIL_HOSTNAME?.trim() || `mail.${domain.hostname}`;
	const isAny = (target: string) => same(target, mailHost) || isResendInboundMx(target) || isInboundSmtpMx(target);
	const matchers: Record<string, (target: string) => boolean> = {
		smtp: (target: string) => same(target, mailHost),
		resend: isResendInboundMx,
		ses: isInboundSmtpMx,
		none: isAny,
	};
	return hasPublicMx(domain.hostname, matchers[domain.receivingProvider] ?? isAny);
}
