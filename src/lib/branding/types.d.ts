export type Branding = {
	appName: string;
	hasCustomIcon: boolean;
};

export type DomainBrandingSummary = {
	id: string;
	hostname: string;
	webmailHostname: string;
	brandAppName: string | null;
	hasCustomIcon: boolean;
	effectiveAppName: string;
	effectiveHasCustomIcon: boolean;
};
