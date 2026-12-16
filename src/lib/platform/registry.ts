import type { StorageConnector } from "@mailflare/plugin-sdk/platform";
import { platformConnectors } from "@/plugins/generated-platform";

export class MissingPlatformConnectorError extends Error {
	constructor(what: string, id: string) {
		super(`The ${what} connector is not in this build. Install "${id}" on Admin → Plugins (or add it to "plugins" in mailflare.config.json) and redeploy.`);
	}
}

/** The object storage connector with this id, if the build has it. */
export function findStorageConnector(id: string): StorageConnector | undefined {
	return platformConnectors.find((connector): connector is StorageConnector => connector.type === "storage" && connector.id === id);
}

/** The storage connector plugins in the build besides the platform's own R2 connector. */
export function storagePlugins(): StorageConnector[] {
	return platformConnectors.filter((connector): connector is StorageConnector => connector.type === "storage" && connector.id !== "r2");
}
