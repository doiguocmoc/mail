import type { domains } from "@/db/schema";

export type DnsRecord = {
	id?: string;
	name?: string;
	type?: string;
	content?: string;
	priority?: number;
	ttl?: number;
};

export type DomainProvisioningChanges = {
	zoneId: string;
	enabledEmailRouting: boolean;
	createdSendingSubdomainTag: string | null;
	createdAddressRules: string[];
};

export type DomainProvisioningError = {
	message: string;
	code?: "MX_RECORDS_CONFLICT";
	status: number;
};

export type DomainProvisioningResult = {
	hostname: string;
	zone: { id: string; name: string };
	routingEnabled: boolean;
	sendingRequested: boolean;
	sendingEnabled: boolean;
	sendingSubdomainTag: string | null;
	routingStatus?: string;
	changes: DomainProvisioningChanges;
};

export type DomainPreflightResult = {
	hostname: string;
	zone: { id: string; name: string };
};

export type DomainRow = typeof domains.$inferSelect;
