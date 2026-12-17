import { normalizeHostname } from "@/lib/domains/utils";
import { MANUAL_ZONE_ID } from "@/lib/domains/provision";
import type { DomainPreflightResult } from "@/lib/domains/types";

export async function preflightDomain(
	_env: AppEnv,
	hostname: string,
): Promise<DomainPreflightResult> {
	return manualDomainPreflight(hostname);
}

/** A domain managed via manual DNS records. */
export function manualDomainPreflight(hostname: string): DomainPreflightResult {
	const normalized = normalizeHostname(hostname);
	return { hostname: normalized, zone: { id: MANUAL_ZONE_ID, name: normalized } };
}

/** First-run domain check: returns manual DNS metadata without external zone calls. */
export async function preflightSetupDomain(
	_env: AppEnv,
	hostname: string,
	_options?: { skipDns?: boolean },
): Promise<DomainPreflightResult> {
	return manualDomainPreflight(hostname);
}
