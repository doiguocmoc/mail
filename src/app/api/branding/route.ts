import { NextResponse } from "next/server";
import { assertAdmin, assertPrimaryAdmin, isAdmin, isPrimaryAdmin } from "@/lib/auth/admin";
import { requireUser } from "@/lib/auth/cookies";
import {
	getBranding,
	getGlobalSettingsBranding,
	resolveBrandingForDomain,
	resolveRequestHost,
	updateBranding,
	updateDomainBranding,
} from "@/lib/branding/service";
import { domainVisibleToActor, listDomainsForActor } from "@/lib/domains/access";
import { webmailHostname } from "@/lib/domains/public-hosts";
import { getEnv } from "@/lib/env";
import { BRANDING_ICON_TYPES, isBrandingIcon, MAX_BRANDING_ICON_SIZE } from "./utils";

export async function GET(request: Request) {
	const env = getEnv();
	const { searchParams } = new URL(request.url);
	if (searchParams.get("scope") === "manage") {
		let user;
		try {
			user = await requireUser(env, request);
			assertAdmin(user);
		} catch {
			return NextResponse.json({ error: "Forbidden" }, { status: 403 });
		}

		const [globalSettings, managedDomains] = await Promise.all([
			getGlobalSettingsBranding(env).catch(() => null),
			listDomainsForActor(env, user),
		]);
		const defaultResolved = resolveBrandingForDomain(globalSettings, null);
		const domains = managedDomains.map((domain) => {
			const effective = resolveBrandingForDomain(globalSettings, domain);
			return {
				id: domain.id,
				hostname: domain.hostname,
				webmailHostname: webmailHostname(domain.hostname, domain.webmailHostname),
				brandAppName: domain.brandAppName ?? null,
				hasCustomIcon: Boolean(domain.brandIconKey),
				effectiveAppName: effective.appName,
				effectiveHasCustomIcon: effective.hasCustomIcon,
			};
		});

		return NextResponse.json(
			{
				canEditDefault: isPrimaryAdmin(user),
				defaultBranding: {
					appName: defaultResolved.appName,
					hasCustomIcon: defaultResolved.hasCustomIcon,
				},
				domains,
			},
			{ headers: { "Cache-Control": "no-store" } },
		);
	}

	const domainId = searchParams.get("domainId")?.trim() || null;
	const host = resolveRequestHost(request.headers);
	return NextResponse.json(await getBranding(env, domainId ? { domainId } : { host }), {
		headers: { "Cache-Control": "no-store" },
	});
}

export async function PUT(request: Request) {
	const env = getEnv();
	let user;
	try {
		user = await requireUser(env, request);
	} catch {
		return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	}

	const form = await request.formData();
	const domainId = String(form.get("domainId") ?? "").trim() || null;
	const appName = String(form.get("appName") ?? "").trim();
	const resetIcon = form.get("resetIcon") === "true" || form.get("resetIcon") === "1";
	const iconValue = form.get("icon");

	if (!domainId) {
		try {
			assertPrimaryAdmin(user);
		} catch {
			return NextResponse.json({ error: "Forbidden" }, { status: 403 });
		}
		if (!appName || appName.length > 60) {
			return NextResponse.json({ error: "App name must be between 1 and 60 characters" }, { status: 400 });
		}
	} else {
		if (!isAdmin(user)) {
			return NextResponse.json({ error: "Forbidden" }, { status: 403 });
		}
		const domain = await domainVisibleToActor(env, user, domainId);
		if (!domain) {
			return NextResponse.json({ error: "Forbidden" }, { status: 403 });
		}
		if (appName.length > 60) {
			return NextResponse.json({ error: "App name must be 60 characters or fewer" }, { status: 400 });
		}
	}

	const icon = isBrandingIcon(iconValue) && iconValue.size > 0 ? iconValue : null;
	if (icon && !BRANDING_ICON_TYPES.includes(icon.type)) {
		return NextResponse.json({ error: "Use a PNG, JPEG, WebP, or GIF image" }, { status: 400 });
	}
	if (icon && icon.size > MAX_BRANDING_ICON_SIZE) {
		return NextResponse.json({ error: "Icon must be 2 MB or smaller" }, { status: 413 });
	}

	try {
		if (!domainId) {
			return NextResponse.json(await updateBranding(env, { appName, icon }));
		}
		return NextResponse.json(await updateDomainBranding(env, domainId, { appName, icon, resetIcon }));
	} catch (error) {
		const message = error instanceof Error ? error.message : "Unable to update branding";
		return NextResponse.json({ error: message }, { status: 500 });
	}
}
