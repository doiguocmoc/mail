import { getBrandingFaviconKey, resolveRequestHost } from "@/lib/branding/service";
import { getEnvAsync } from "@/lib/env";

export const dynamic = "force-dynamic";
export const revalidate = 0;

async function getDefaultFavicon(env: AppEnv, noStore = false): Promise<Response> {
	const asset = await env.ASSETS.fetch("https://lbkmail.local/icon-96.png");
	const headers = new Headers(asset.headers);
	if (asset.ok) {
		headers.set("Cache-Control", noStore ? "no-store" : "public, max-age=3600");
		headers.set("Vary", "Host");
	}
	return new Response(asset.body, {
		status: asset.status,
		statusText: asset.statusText,
		headers,
	});
}

export async function GET(request?: Request) {
	const env = await getEnvAsync();
	const domainId = request ? new URL(request.url).searchParams.get("domainId")?.trim() || null : null;
	try {
		const host = request ? resolveRequestHost(request.headers) : null;
		const faviconKey = await getBrandingFaviconKey(env, domainId ? { domainId } : { host });
		if (faviconKey) {
			const object = await env.BUCKET.get(faviconKey);
			if (object) {
				return new Response(object.body, {
					headers: {
						"Content-Type": object.httpMetadata?.contentType ?? "image/x-icon",
						"Cache-Control": domainId ? "no-store" : "public, max-age=3600",
						"Vary": "Host",
						"X-Content-Type-Options": "nosniff",
					},
				});
			}
		}
	} catch {
		// Fall back to the packaged icon until the favicon migration is available.
	}
	return getDefaultFavicon(env, Boolean(domainId));
}
