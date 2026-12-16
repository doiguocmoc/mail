export type PublicUrlParse = { ok: true; url: string | null } | { ok: false };

/** Accepts an origin only: http(s)://host[:port], with no credentials, path, query or hash. */
export function parsePublicUrl(value: unknown): PublicUrlParse {
	if (value === null || value === undefined) return { ok: true, url: null };
	if (typeof value !== "string") return { ok: false };
	const text = value.trim();
	if (!text) return { ok: true, url: null };
	if (text.length > 255) return { ok: false };
	try {
		const url = new URL(text);
		if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false };
		if (url.username || url.password) return { ok: false };
		if (url.pathname !== "/" && url.pathname !== "") return { ok: false };
		if (url.search || url.hash) return { ok: false };
		return { ok: true, url: url.origin };
	} catch {
		return { ok: false };
	}
}
