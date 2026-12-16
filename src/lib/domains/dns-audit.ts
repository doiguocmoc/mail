import type { CfDnsRecord } from "@/lib/cloudflare-api.types";
import { queryDns, type DnsQueryType } from "@/lib/dns-query";
import { evaluateSpf } from "./spf";

export type DnsAuthRecord = "mx" | "spf" | "dkim" | "dmarc";
export type DnsAuthStatus = "ok" | "missing" | "unknown";

export type DnsAuthCheck = {
	record: DnsAuthRecord;
	label: string;
	name: string;
	status: DnsAuthStatus;
	found: string[];
};

export type DomainDnsAudit = {
	mx: DnsAuthCheck;
	spf: DnsAuthCheck;
	dkim: DnsAuthCheck;
	dmarc: DnsAuthCheck;
};

type AuditInput = {
	routing: { records: CfDnsRecord[]; missing: CfDnsRecord[]; status?: string };
	sending: CfDnsRecord[];
	dkimSelector?: string;
};

function isTxt(record: CfDnsRecord) {
	return record.type?.toUpperCase() === "TXT";
}

async function check(
	record: DnsAuthRecord,
	label: string,
	name: string,
	type: DnsQueryType,
	matches: (value: string) => boolean,
): Promise<DnsAuthCheck> {
	try {
		const answers = await queryDns(name, type);
		const found = answers.filter(matches);
		return { record, label, name, status: found.length > 0 ? "ok" : "missing", found };
	} catch {
		return { record, label, name, status: "unknown", found: [] };
	}
}

/** The first name with a match wins; a failed lookup counts only when nothing else answered. */
function firstResult(results: DnsAuthCheck[]): DnsAuthCheck {
	return results.find((result) => result.status === "ok") ?? results.find((result) => result.status === "unknown") ?? results[0];
}

/** The host the self-hosted SMTP server sends from: `a:<host>` in the manual SPF record, else `mail.<domain>`. */
function manualSpfHost(hostname: string, view: AuditInput): string {
	const expected = [...view.routing.records, ...view.routing.missing]
		.find((record) => isTxt(record) && /^v=spf1(?:\s|$)/i.test((record.content ?? "").trim()));
	const host = expected?.content?.match(/\ba:([^\s]+)/i)?.[1]?.replace(/\.$/, "");
	return host || `mail.${hostname}`;
}

const IPV4_ADDRESS = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

function isLocalAddress(address: string): boolean {
	if (IPV4_ADDRESS.test(address)) {
		const [a, b] = address.split(".").map(Number);
		return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
	}
	const lower = address.toLowerCase();
	return lower === "::1" || lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd");
}

/**
 * The public addresses this install sends from. APP_URL is the install's own
 * address (usually the VPS IP or a hostname pointing at it), so it is a better
 * reference than the domain's currently published mail-host record, which may
 * still point at the old mail provider.
 */
export async function resolveSenderAddresses(env: Pick<CloudflareEnv, "APP_URL">): Promise<string[] | undefined> {
	const configured = env.APP_URL?.trim();
	if (!configured) return undefined;
	let hostname: string;
	try {
		hostname = new URL(configured).hostname;
	} catch {
		return undefined;
	}
	if (hostname.startsWith("[") && hostname.endsWith("]")) hostname = hostname.slice(1, -1);
	const literal = IPV4_ADDRESS.test(hostname) || hostname.includes(":");
	if (literal) return isLocalAddress(hostname) ? undefined : [hostname];
	if (hostname === "localhost") return undefined;
	try {
		const [v4, v6] = await Promise.all([queryDns(hostname, "A"), queryDns(hostname, "AAAA")]);
		const addresses = [...v4.filter((address) => IPV4_ADDRESS.test(address)), ...v6].filter((address) => !isLocalAddress(address));
		return addresses.length > 0 ? addresses : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Presence is not enough for a self-hosted sender: a domain can publish a
 * valid SPF record for another mail provider that does not authorize this
 * server's IP. For manual DNS, evaluate the published record for the mail
 * host's addresses (following a, mx, include and redirect).
 */
async function checkSpf(hostname: string, sendingProvider: string | undefined, mailHost?: string, senderAddresses?: string[]): Promise<DnsAuthCheck> {
	const names = spfNames(hostname, sendingProvider);
	const results = await Promise.all(names.map(async (name): Promise<DnsAuthCheck> => {
		const base = { record: "spf" as const, label: "SPF", name };
		try {
			const answers = await queryDns(name, "TXT");
			const records = answers.filter((value) => /^v=spf1(?:\s|$)/i.test(value.trim())).map((value) => value.trim());
			if (records.length === 0) return { ...base, status: "missing", found: [] };
			if (!mailHost && !senderAddresses) return { ...base, status: "ok", found: records };
			// Multiple SPF records for one name are a permanent SPF error.
			if (records.length > 1) return { ...base, status: "missing", found: [] };
			let addresses: string[];
			if (senderAddresses && senderAddresses.length > 0) {
				addresses = senderAddresses;
			} else {
				try {
					const [v4, v6] = await Promise.all([queryDns(mailHost!, "A"), queryDns(mailHost!, "AAAA")]);
					addresses = [...v4.filter((address) => IPV4_ADDRESS.test(address)), ...v6];
				} catch {
					return { ...base, status: "unknown", found: [] };
				}
			}
			if (addresses.length === 0) return { ...base, status: "missing", found: [] };
			let temporaryError = false;
			for (const record of records) {
				let authorized = true;
				for (const address of addresses) {
					const result = await evaluateSpf(name, record, address, queryDns);
					if (result === "temperror") temporaryError = true;
					if (result !== "pass") {
						authorized = false;
						break;
					}
				}
				if (authorized) return { ...base, status: "ok", found: [record] };
			}
			return { ...base, status: temporaryError ? "unknown" : "missing", found: [] };
		} catch {
			return { ...base, status: "unknown", found: [] };
		}
	}));
	return firstResult(results);
}

/**
 * Where a sender's SPF record may live. Resend puts it on its return-path
 * subdomains — `send.<domain>` (a TXT, or a CNAME whose target carries the TXT)
 * and `rsend.<domain>` on newer domains — never on the apex.
 */
function spfNames(hostname: string, sendingProvider?: string): string[] {
	return sendingProvider === "resend" ? [hostname, `send.${hostname}`, `rsend.${hostname}`] : [hostname];
}

/**
 * Independently verifies the public DNS a domain needs, rather than trusting
 * the zone records the Cloudflare API reports. MX and DMARC are checked at
 * their canonical names, SPF at the names the sending provider uses; DKIM uses
 * the selector the sending subdomain was provisioned with. A name that
 * resolves is "ok", one that answers NXDOMAIN is "missing", and a lookup that
 * fails outright is "unknown".
 */
export async function auditDomainDns(
	hostname: string,
	view: AuditInput,
	sendingProvider?: string,
	options?: { senderAddresses?: string[] },
): Promise<DomainDnsAudit> {
	const expected = [...view.routing.records, ...view.routing.missing, ...view.sending];
	// Cloudflare reports the selector it signs with, which is more reliable than
	// guessing from the subdomain's DNS records (whose names may be relative).
	const dkimName =
		(view.dkimSelector
			? `${view.dkimSelector}._domainkey.${hostname}`
			: undefined) ??
		expected.find((record) => isTxt(record) && /_domainkey/i.test(record.name ?? ""))?.name ??
		(sendingProvider === "resend" ? `resend._domainkey.${hostname}` : undefined);

	const manualHost = view.routing.status === "manual" ? manualSpfHost(hostname, view) : undefined;
	const [mx, spf, dmarc] = await Promise.all([
		check("mx", "MX", hostname, "MX", (value) => !/^0\s*\.?$/.test(value.trim())),
		checkSpf(hostname, sendingProvider, manualHost, options?.senderAddresses),
		check("dmarc", "DMARC", `_dmarc.${hostname}`, "TXT", (value) => /v=DMARC1/i.test(value)),
	]);

	const dkim: DnsAuthCheck = dkimName
		? await check("dkim", "DKIM", dkimName, "TXT", () => true)
		: {
				record: "dkim",
				label: "DKIM",
				name: `*._domainkey.${hostname}`,
				status: "unknown",
				found: [],
			};

	return { mx, spf, dkim, dmarc };
}
