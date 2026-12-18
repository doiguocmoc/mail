import type { Branding, DomainBrandingSummary } from "@/lib/branding/types";

export type BrandingFormResponse = {
	appName?: string;
	hasCustomIcon?: boolean;
	error?: string;
};

export type BrandingManageResponse = {
	canEditDefault: boolean;
	defaultBranding: Branding;
	domains: DomainBrandingSummary[];
	error?: string;
};
