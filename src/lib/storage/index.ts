import { activeStorage } from "@/lib/storage/active";
import { StorageSelectionError } from "@/lib/storage/selection";
import { openB2Bucket } from "@/lib/storage/b2-bucket";
import { storagePlugins } from "@/lib/platform/registry";

const wrapped = new WeakMap<object, AppEnv>();
const proxies = new WeakSet<object>();

/**
 * Returns env with BUCKET served by the storage `activeStorage` picks: `LBKMAIL_STORAGE` when set, else Backblaze B2
 * (B2_*), AWS S3 (S3_*), a storage plugin whose variables are set, or the local file bucket.
 */
export function withStorage(env: AppEnv): AppEnv {
	if (proxies.has(env)) return env;
	const cached = wrapped.get(env);
	if (cached) return cached;
	const choice = activeStorage(env);
	if (choice.source === "bucket") return serveWith(env, openB2Bucket(choice.config));
	if (choice.source === "plugin") return withPluginStorage(env, choice.provider);
	return env;
}

function serveWith(env: AppEnv, bucket: unknown): AppEnv {
	const proxy = new Proxy(env, { get: (target, property) => (property === "BUCKET" ? bucket : Reflect.get(target, property)) });
	wrapped.set(env, proxy);
	proxies.add(proxy);
	return proxy;
}

/** A storage connector plugin serves `BUCKET`. */
function withPluginStorage(env: AppEnv, id: string): AppEnv {
	const vars = env as unknown as Record<string, unknown>;
	const connector = storagePlugins().find((candidate) => candidate.id === id);
	if (!connector) throw new StorageSelectionError(`The storage plugin "${id}" is not in this build.`);
	const bucket = connector.open(vars);
	if (!bucket) throw new Error(`The storage plugin "${id}" is selected but not set up.${connector.problem?.(vars) ? ` ${connector.problem(vars)}` : ""}`);
	return serveWith(env, bucket);
}
