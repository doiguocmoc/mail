import type { DnsAuthRecord } from "@/lib/domains/dns-audit";
import type { DomainRow } from "@/lib/domains/types";

/**
 * Self-hosted installations manage DNS manually at their DNS provider.
 */
export async function setupDomainDnsRecord(
	_env: AppEnv,
	_domain: DomainRow,
	_record: DnsAuthRecord,
	_options: { replaceMx?: boolean } = {},
): Promise<void> {
	throw new Error("DNS for this domain is managed manually");
}
