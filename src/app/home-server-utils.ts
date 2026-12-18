import { cache } from "react";
import { headers } from "next/headers";
import { getBranding, resolveRequestHost } from "@/lib/branding/service";
import { getEnv } from "@/lib/env";
import { DEFAULT_BRANDING } from "@/components/branding-provider-utils";

export const getHomeBranding = cache(async () => {
	try {
		let host: string | null = null;
		try {
			host = resolveRequestHost(await headers());
		} catch {
			// Ignore when rendered outside an active request (e.g. static metadata).
		}
		return await getBranding(getEnv(), { host });
	} catch {
		return DEFAULT_BRANDING;
	}
});
