import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { appSettings } from "@/db/schema";
import { getNodeEnv } from "@/lib/runtime";
import { parsePublicUrl } from "@/lib/public-url";

export type { PublicUrlParse } from "@/lib/public-url";
export { parsePublicUrl } from "@/lib/public-url";

const processEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
/** The value from the container environment, used when the admin setting is empty. */
const envDefault = processEnv?.APP_URL?.trim().replace(/\/+$/, "") || null;

/** The public address saved in Admin -> General, or null when it has not been set there. */
export async function loadStoredPublicUrl(env: CloudflareEnv): Promise<string | null> {
	try {
		const [row] = await getDb(env).select({ appUrl: appSettings.appUrl }).from(appSettings).where(eq(appSettings.id, "default")).limit(1);
		const parsed = parsePublicUrl(row?.appUrl);
		return parsed.ok ? parsed.url : null;
	} catch {
		return null;
	}
}

/**
 * Applies the effective public URL to the Node process so request origins,
 * links, passkeys, MCP and sharing use it immediately, without editing
 * `.env.docker` or restarting. Passing null restores APP_URL from the
 * container environment.
 */
export function applyRuntimePublicUrl(value: string | null | undefined): void {
	const effective = value?.trim().replace(/\/+$/, "") || envDefault || undefined;
	const nodeEnv = getNodeEnv();
	if (nodeEnv) nodeEnv.APP_URL = effective;
	if (processEnv) {
		if (effective) processEnv.APP_URL = effective;
		else delete processEnv.APP_URL;
	}
}
