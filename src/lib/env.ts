import { getNodeEnv } from "@/lib/runtime";
import { withDatabase } from "@/db/with-database";
import { withStorage } from "@/lib/storage";

export function getEnv(): AppEnv {
	const base = getNodeEnv();
	if (!base) {
		throw new Error("LBK Mail Node runtime environment is not initialized.");
	}
	return withDatabase(withStorage(base));
}

export async function getEnvAsync(): Promise<AppEnv> {
	return getEnv();
}
