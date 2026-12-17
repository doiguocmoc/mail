import type { DomainProvisioningChanges } from "@/lib/domains/types";

/**
 * Self-hosted deployments manage DNS manually, so there is no remote zone state to undo.
 */
export async function rollbackDomainProvisioning(
	_env: AppEnv,
	_changes: DomainProvisioningChanges,
): Promise<void> {}
