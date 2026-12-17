import catalogJson from "@/plugins/catalog.json";
import type { PluginCatalog, PluginSyncStatus } from "./list-types";
import { getPluginStates } from "./state";

export const catalog = catalogJson as unknown as PluginCatalog;

export async function pluginChoices(env: AppEnv): Promise<Map<string, "install" | "remove">> {
	return new Map([...(await getPluginStates(env))].flatMap(([id, state]) => (state.choice ? [[id, state.choice] as const] : [])));
}

export async function getSyncStatus(_env: AppEnv): Promise<PluginSyncStatus> {
	return { state: "manual", detail: "Self-hosted installs choose plugins when the image is built", checkedAt: null };
}

export async function syncPluginList(_env: AppEnv, _now: Date = new Date(), _fetcher: typeof fetch = fetch): Promise<void> {}
