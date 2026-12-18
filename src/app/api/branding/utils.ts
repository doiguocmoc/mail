import type { UploadedBrandingIcon } from "./types";

export const MAX_BRANDING_ICON_SIZE = 2 * 1024 * 1024;
export const BRANDING_ICON_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export const BRANDING_FAVICON_TYPES = [
	"image/x-icon",
	"image/vnd.microsoft.icon",
	"image/png",
	"image/svg+xml",
	"image/webp",
	"image/jpeg",
	"image/gif",
];

export function isBrandingIcon(value: FormDataEntryValue | null): value is UploadedBrandingIcon {
	return value !== null && typeof value !== "string" && typeof value.arrayBuffer === "function";
}

export function isValidFaviconFile(file: UploadedBrandingIcon): boolean {
	const type = file.type.trim().toLowerCase();
	if (BRANDING_FAVICON_TYPES.includes(type)) return true;
	// Browsers often report "" or "application/octet-stream" for .ico files.
	const isIcoName = "name" in file && typeof file.name === "string" && file.name.trim().toLowerCase().endsWith(".ico");
	return isIcoName && (type === "" || type === "application/octet-stream");
}
