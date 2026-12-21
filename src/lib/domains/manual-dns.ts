import type { DomainDnsView } from "@/lib/domains/service";
import { resolveSenderAddresses } from "@/lib/domains/dns-audit";
import { isNodeRuntime } from "@/lib/runtime";
import { getStoredMailHostname } from "@/lib/postfix-bridge";

function resolveWebmailHostname(domainHostname: string, custom?: string | null): string {
	const configured = custom?.trim().toLowerCase().replace(/\.$/, "").replace(/:\d+$/, "") ?? "";
	return configured || `mail.${domainHostname.trim().toLowerCase().replace(/\.$/, "")}`;
}

/**
 * The DNS a self-hosted install needs when LBK Mail is not managing the
 * zone. Rendered as "missing" until the operator confirms, since the app
 * cannot read their DNS; the records are what the SMTP listener and an
 * SMTP relay expect. Only the self-hosted server has a mail listener, so
 * elsewhere only DMARC is listed: MX and SPF come from the providers.
 */
export async function getManualDomainDns(
	env: AppEnv,
	hostname: string,
	customWebmailHostname?: string | null,
): Promise<DomainDnsView> {
	const nodeRuntime = isNodeRuntime(env);
	const storedMailHost = nodeRuntime ? getStoredMailHostname() : null;
	const mailHost = storedMailHost || process.env.MAIL_HOSTNAME?.trim() || `mail.${hostname}`;
	const webmailHost = resolveWebmailHostname(hostname, customWebmailHostname);
	const selector = process.env.DKIM_SELECTOR?.trim() || "mail";
	const publicKey = process.env.DKIM_PUBLIC_KEY?.trim();
	const senderAddresses = nodeRuntime ? await resolveSenderAddresses(env) : undefined;
	// The webmail host needs an A/AAAA record at this install's public address; MX and SPF use the server's Postfix mail host.
	const webmailAddressRecords = (senderAddresses ?? []).slice(0, 2).map((address) => ({
		type: address.includes(":") ? "AAAA" : "A",
		name: webmailHost,
		content: address,
		ttl: 3600,
	}));
	const mailHostRecords = [
		...webmailAddressRecords,
		{ type: "MX", name: hostname, content: `10 ${mailHost}`, ttl: 3600 },
		{ type: "TXT", name: hostname, content: `v=spf1 a:${mailHost} ~all`, ttl: 3600 },
	];
	const dkimRecords = nodeRuntime && publicKey
		? [{ type: "TXT", name: `${selector}._domainkey.${hostname}`, content: `v=DKIM1; k=rsa; p=${publicKey}`, ttl: 3600 }]
		: [];
	const records = [
		...(nodeRuntime ? mailHostRecords : []),
		...dkimRecords,
		{ type: "TXT", name: `_dmarc.${hostname}`, content: "v=DMARC1; p=none", ttl: 3600 },
	];
	const mailer = env.EMAIL as unknown as { configured?: boolean };
	return {
		routing: { records: [], missing: records, status: "manual" },
		sending: [],
		sendingEnabled: mailer?.configured === true,
		...(nodeRuntime ? { dkimSelector: selector } : {}),
	};
}
