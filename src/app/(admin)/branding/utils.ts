import { authFetch } from "@/lib/auth/client";
import type { BrandingFormResponse, BrandingManageResponse } from "./types";

export const BRANDING_ICON_ACCEPT = "image/png,image/jpeg,image/webp,image/gif";

export async function fetchManageBranding(): Promise<BrandingManageResponse> {
	const response = await authFetch("/api/branding?scope=manage", { cache: "no-store" });
	const data = (await response.json()) as BrandingManageResponse;
	if (!response.ok) throw new Error(data.error ?? "Unable to load branding settings");
	return data;
}

export async function saveBranding(input: {
	domainId?: string | null;
	appName: string;
	icon?: File | null;
	resetIcon?: boolean;
}): Promise<BrandingFormResponse> {
	const form = new FormData();
	if (input.domainId) form.set("domainId", input.domainId);
	form.set("appName", input.appName);
	if (input.icon) form.set("icon", input.icon, input.icon.name);
	if (input.resetIcon) form.set("resetIcon", "true");
	const response = await authFetch("/api/branding", { method: "PUT", body: form });
	const data = (await response.json()) as BrandingFormResponse;
	if (!response.ok) throw new Error(data.error ?? "Unable to save branding");
	return data;
}
