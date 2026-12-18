export type Branding = {
	appName: string;
	hasCustomIcon: boolean;
	hasCustomFavicon?: boolean;
	iconVersion?: string | null;
	faviconVersion?: string | null;
};

export type DomainBrandingSummary = {
	id: string;
	hostname: string;
	webmailHostname: string;
	brandAppName: string | null;
	hasCustomIcon: boolean;
	hasCustomFavicon: boolean;
	effectiveAppName: string;
	effectiveHasCustomIcon: boolean;
	effectiveHasCustomFavicon: boolean;
};
