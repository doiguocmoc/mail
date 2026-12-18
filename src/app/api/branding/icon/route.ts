import { getBrandingIconKey, resolveRequestHost } from "@/lib/branding/service";
import { getEnvAsync } from "@/lib/env";

export const dynamic = "force-dynamic";
export const revalidate = 0;

async function getDefaultIcon(env: AppEnv): Promise<Response> {
	const asset = await env.ASSETS.fetch("https://lbkmail.local/icon-96.png");
	const headers = new Headers(asset.headers);
	// The asset binding defaults to revalidation; this endpoint uses a versioned URL on changes.
	if (asset.ok) {
		headers.set("Cache-Control", "public, max-age=3600");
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
	try {
		const domainId = request ? new URL(request.url).searchParams.get("domainId")?.trim() || null : null;
		const host = request ? resolveRequestHost(request.headers) : null;
		const iconKey = await getBrandingIconKey(env, domainId ? { domainId } : { host });
		if (iconKey) {
			const object = await env.BUCKET.get(iconKey);
			if (object) {
				return new Response(object.body, {
					headers: {
						"Content-Type": object.httpMetadata?.contentType ?? "image/png",
						// Changing the icon bumps the `v` query in this tab; other tabs pick it up within the hour.
						"Cache-Control": "public, max-age=3600",
						"Vary": "Host",
						"X-Content-Type-Options": "nosniff",
					},
				});
			}
		}
	} catch {
		// Use the packaged icon until the branding migration is available.
	}
	return getDefaultIcon(env);
}
