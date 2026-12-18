import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { appSettings, domains } from "@/db/schema";
import { normalizePublicHostname, webmailHostname } from "@/lib/domains/public-hosts";
import type { Branding } from "./types";

export const APP_SETTINGS_ID = "default";
export const DEFAULT_APP_NAME = "LBK Mail";
export const BRANDING_ICON_KEY = "branding/app-icon";

export function domainBrandingIconKey(domainId: string): string {
	return `branding/domains/${domainId}/app-icon`;
}

export function domainBrandingFaviconKey(domainId: string): string {
	return `branding/domains/${domainId}/favicon`;
}

export function resolveRequestHost(headers: Pick<Headers, "get">): string | null {
	const raw = headers.get("x-forwarded-host")?.split(",")[0] ?? headers.get("host") ?? "";
	const normalized = normalizePublicHostname(raw);
	return normalized || null;
}

export function matchDomainByHost<T extends { hostname: string; webmailHostname?: string | null }>(
	rows: T[],
	host: string | null,
): T | null {
	const normalizedHost = host ? normalizePublicHostname(host) : "";
	if (!normalizedHost) return null;

	// Prefer exact match on configured webmailHostname, then default mail.<hostname>, then apex <hostname>.
	for (const row of rows) {
		if (row.webmailHostname && normalizePublicHostname(row.webmailHostname) === normalizedHost) {
			return row;
		}
	}
	for (const row of rows) {
		if (webmailHostname(row.hostname) === normalizedHost) {
			return row;
		}
	}
	for (const row of rows) {
		if (normalizePublicHostname(row.hostname) === normalizedHost) {
			return row;
		}
	}
	return null;
}

export function resolveBrandingForDomain(
	globalSettings: { appName?: string | null; iconKey?: string | null } | null,
	domain: { brandAppName?: string | null; brandIconKey?: string | null; brandFaviconKey?: string | null } | null,
): { appName: string; iconKey: string | null; hasCustomIcon: boolean; faviconKey: string | null; hasCustomFavicon: boolean } {
	if (domain) {
		const appName = domain.brandAppName?.trim() || DEFAULT_APP_NAME;
		const iconKey = domain.brandIconKey || null;
		const faviconKey = domain.brandFaviconKey || domain.brandIconKey || null;
		return {
			appName,
			iconKey,
			hasCustomIcon: Boolean(iconKey),
			faviconKey,
			hasCustomFavicon: Boolean(faviconKey),
		};
	}
	const appName = globalSettings?.appName?.trim() || DEFAULT_APP_NAME;
	const iconKey = globalSettings?.iconKey || null;
	return {
		appName,
		iconKey,
		hasCustomIcon: Boolean(iconKey),
		faviconKey: iconKey,
		hasCustomFavicon: Boolean(iconKey),
	};
}

export async function getGlobalSettingsBranding(env: AppEnv): Promise<{ appName: string | null; iconKey: string | null } | null> {
	const [settings] = await getDb(env)
		.select({ appName: appSettings.appName, iconKey: appSettings.iconKey })
		.from(appSettings)
		.where(eq(appSettings.id, APP_SETTINGS_ID))
		.limit(1);
	return settings ?? null;
}

async function findDomainBranding(
	env: AppEnv,
	options?: { host?: string | null; domainId?: string | null },
): Promise<{ brandAppName: string | null; brandIconKey: string | null; brandFaviconKey: string | null } | null> {
	const db = getDb(env);
	if (options?.domainId) {
		const [row] = await db
			.select({
				brandAppName: domains.brandAppName,
				brandIconKey: domains.brandIconKey,
				brandFaviconKey: domains.brandFaviconKey,
			})
			.from(domains)
			.where(eq(domains.id, options.domainId))
			.limit(1);
		return row ?? null;
	}
	if (options?.host) {
		const rows = await db
			.select({
				hostname: domains.hostname,
				webmailHostname: domains.webmailHostname,
				brandAppName: domains.brandAppName,
				brandIconKey: domains.brandIconKey,
				brandFaviconKey: domains.brandFaviconKey,
			})
			.from(domains);
		return matchDomainByHost(rows, options.host);
	}
	return null;
}

async function getObjectVersion(env: AppEnv, key: string | null): Promise<string | null> {
	if (!key) return null;
	try {
		const head = await env.BUCKET.head(key);
		return head?.etag ?? null;
	} catch {
		return null;
	}
}

export async function getBranding(
	env: AppEnv,
	options?: { host?: string | null; domainId?: string | null },
): Promise<Branding> {
	try {
		const globalSettings = await getGlobalSettingsBranding(env);
		const domain = await findDomainBranding(env, options);
		const resolved = resolveBrandingForDomain(globalSettings, domain);
		const iconVersion = await getObjectVersion(env, resolved.iconKey);
		const faviconVersion =
			resolved.faviconKey === resolved.iconKey
				? iconVersion
				: await getObjectVersion(env, resolved.faviconKey);
		return {
			appName: resolved.appName,
			hasCustomIcon: resolved.hasCustomIcon,
			hasCustomFavicon: resolved.hasCustomFavicon,
			iconVersion,
			faviconVersion,
		};
	} catch {
		return { appName: DEFAULT_APP_NAME, hasCustomIcon: false, hasCustomFavicon: false, iconVersion: null, faviconVersion: null };
	}
}

export async function getBrandingIconKey(
	env: AppEnv,
	options?: { host?: string | null; domainId?: string | null },
): Promise<string | null> {
	try {
		const domain = await findDomainBranding(env, options);
		if (domain) return domain.brandIconKey ?? null;
	} catch {
		// Fall through to global settings.
	}
	const globalSettings = await getGlobalSettingsBranding(env);
	return globalSettings?.iconKey ?? null;
}

export async function getBrandingFaviconKey(
	env: AppEnv,
	options?: { host?: string | null; domainId?: string | null },
): Promise<string | null> {
	try {
		const domain = await findDomainBranding(env, options);
		if (domain) return domain.brandFaviconKey ?? domain.brandIconKey ?? null;
	} catch {
		// Fall through to global settings.
	}
	const globalSettings = await getGlobalSettingsBranding(env);
	return globalSettings?.iconKey ?? null;
}

export async function updateBranding(
	env: AppEnv,
	input: { appName: string; icon?: File | null },
): Promise<Branding> {
	let iconKey: string | undefined;
	if (input.icon) {
		iconKey = BRANDING_ICON_KEY;
		await env.BUCKET.put(iconKey, await input.icon.arrayBuffer(), {
			httpMetadata: { contentType: input.icon.type },
		});
	}

	await getDb(env)
		.insert(appSettings)
		.values({
			id: APP_SETTINGS_ID,
			appName: input.appName,
			iconKey: iconKey ?? null,
		})
		.onConflictDoUpdate({
			target: appSettings.id,
			set: {
				appName: input.appName,
				...(iconKey ? { iconKey } : {}),
				updatedAt: new Date(),
			},
		});
	return getBranding(env);
}

function resolveFaviconContentType(file: File): string {
	const type = file.type.trim().toLowerCase();
	if (type && type !== "application/octet-stream") return type;
	if (file.name.trim().toLowerCase().endsWith(".ico")) return "image/x-icon";
	return "image/png";
}

export async function updateDomainBranding(
	env: AppEnv,
	domainId: string,
	input: { appName?: string | null; icon?: File | null; resetIcon?: boolean; favicon?: File | null; resetFavicon?: boolean },
): Promise<Branding> {
	let brandIconKey: string | null | undefined;
	if (input.icon) {
		brandIconKey = domainBrandingIconKey(domainId);
		await env.BUCKET.put(brandIconKey, await input.icon.arrayBuffer(), {
			httpMetadata: { contentType: input.icon.type },
		});
	} else if (input.resetIcon) {
		brandIconKey = null;
		try {
			await env.BUCKET.delete(domainBrandingIconKey(domainId));
		} catch {
			// Ignore missing object when resetting icon.
		}
	}

	let brandFaviconKey: string | null | undefined;
	if (input.favicon) {
		brandFaviconKey = domainBrandingFaviconKey(domainId);
		await env.BUCKET.put(brandFaviconKey, await input.favicon.arrayBuffer(), {
			httpMetadata: { contentType: resolveFaviconContentType(input.favicon) },
		});
	} else if (input.resetFavicon) {
		brandFaviconKey = null;
		try {
			await env.BUCKET.delete(domainBrandingFaviconKey(domainId));
		} catch {
			// Ignore missing object when resetting favicon.
		}
	}

	const brandAppName = input.appName?.trim() || null;
	await getDb(env)
		.update(domains)
		.set({
			brandAppName,
			...(brandIconKey !== undefined ? { brandIconKey } : {}),
			...(brandFaviconKey !== undefined ? { brandFaviconKey } : {}),
		})
		.where(eq(domains.id, domainId));

	return getBranding(env, { domainId });
}
