import { normalizeHostname } from "@/lib/domains/utils";
import type { DomainProvisioningResult } from "@/lib/domains/types";

export function shouldBindEmailCatchAllToWorker(_env?: Pick<AppEnv, "LBKMAIL_RUNTIME">): boolean {
	return false;
}

/**
 * Zone id recorded for domains managed with manual DNS records.
 */
export const MANUAL_ZONE_ID = "manual";

export function isManualZone(zoneId: string | null | undefined): boolean {
	return zoneId === MANUAL_ZONE_ID;
}

export async function provisionDomain(
	_env: AppEnv,
	hostname: string,
	options?: { enableRouting?: boolean; enableSending?: boolean; replaceMxRecords?: boolean; skipDns?: boolean },
): Promise<DomainProvisioningResult> {
	const normalized = normalizeHostname(hostname);
	return {
		hostname: normalized,
		zone: { id: MANUAL_ZONE_ID, name: normalized },
		routingEnabled: options?.enableRouting ?? true,
		sendingRequested: options?.enableSending ?? true,
		sendingEnabled: false,
		sendingSubdomainTag: null,
		routingStatus: "manual",
		changes: {
			zoneId: MANUAL_ZONE_ID,
			enabledEmailRouting: false,
			createdSendingSubdomainTag: null,
			createdAddressRules: [],
		},
	};
}
