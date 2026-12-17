/**
 * Resolve the real client IP for rate limiting and audit metadata.
 *
 * The self-host server resolves the IP at the socket (or the proxy hop it
 * appended under TRUST_PROXY), stamps it into x-lbkmail-client-ip, and
 * strips every client-supplied forwarding header before app code runs.
 * A bare x-forwarded-for is the last resort — its rightmost hop is the least
 * attacker-controlled entry.
 */
export function getClientIp(request: Request): string | null {
	return (
		headerValue(request, "x-lbkmail-client-ip") ||
		headerValue(request, "x-forwarded-for")?.split(",").at(-1)?.trim() ||
		null
	);
}

function headerValue(request: Request, name: string): string | null {
	return request.headers.get(name)?.trim() || null;
}
