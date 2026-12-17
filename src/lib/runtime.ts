/**
 * Self-hosted Node runtime environment accessor. The server builds an `AppEnv`
 * object and publishes it on `globalThis` before Next starts, so route handlers
 * reach it through `getEnv()`.
 */
declare global {
	var __lbkmailNodeEnv: AppEnv | undefined;
}

export function getNodeEnv(): AppEnv | undefined {
	return globalThis.__lbkmailNodeEnv;
}

export function isNodeRuntime(_env?: Pick<AppEnv, "LBKMAIL_RUNTIME">): boolean {
	return true;
}

export function isOffWorkers(_env?: Pick<AppEnv, "LBKMAIL_RUNTIME">): boolean {
	return true;
}
