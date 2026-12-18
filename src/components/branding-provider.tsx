"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { Branding } from "@/lib/branding/types";
import type { BrandingContextValue } from "./branding-provider-types";
import { DEFAULT_BRANDING, fetchBranding } from "./branding-provider-utils";

const BrandingContext = createContext<BrandingContextValue | null>(null);

export function BrandingProvider({ children, initialBranding }: { children: React.ReactNode; initialBranding?: Branding }) {
	const [branding, setBranding] = useState(initialBranding ?? DEFAULT_BRANDING);
	const [iconVersion, setIconVersion] = useState(0);

	function applyBranding(nextBranding: Branding) {
		const nextVersion = Date.now();
		setBranding(nextBranding);
		setIconVersion(nextVersion);
		if (document.title === "LBK Mail" || document.title === branding.appName) {
			document.title = nextBranding.appName;
		}
		const nextFaviconVersion = nextBranding.faviconVersion || String(nextVersion);
		const nextFaviconHref =
			nextBranding.hasCustomFavicon || nextBranding.hasCustomIcon
				? `/api/branding/favicon?v=${encodeURIComponent(nextFaviconVersion)}`
				: "/icon-96.png";
		for (const faviconLink of document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="shortcut icon"]')) {
			faviconLink.href = nextFaviconHref;
		}
	}

	async function refreshBranding() {
		applyBranding(await fetchBranding());
	}

	useEffect(() => {
		// The server layout already supplied the branding; refetching it on mount is
		// a second round trip that competes with the rest of the boot.
		if (!initialBranding) void fetchBranding().then(applyBranding);
	}, [initialBranding]);

	const resolvedIconVersion = branding.iconVersion || String(iconVersion);
	return (
		<BrandingContext.Provider value={{
			...branding,
			iconUrl: branding.hasCustomIcon ? `/api/branding/icon?v=${encodeURIComponent(resolvedIconVersion)}` : "/icon-96.png",
			refreshBranding,
		}}>
			{children}
		</BrandingContext.Provider>
	);
}

export function useBranding() {
	return useContext(BrandingContext) ?? {
		...DEFAULT_BRANDING,
		iconUrl: "/icon-96.png",
		refreshBranding: async () => undefined,
	};
}
