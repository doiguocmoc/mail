import { queryDns } from "@/lib/dns-query";
import { webmailHostname } from "@/lib/domains/public-hosts";

export type WebmailSslStatus = {
	hostname: string;
	url: string;
	ssl: "active" | "pending" | "error";
	reason?: "dns" | "certificate" | "http";
};

/**
 * Checks (and, through the reverse proxy's On-Demand TLS, triggers issuance of) the HTTPS
 * certificate for a domain's webmail host `mail.<domain>`. The request is made from the server
 * to the public hostname, so Caddy obtains the certificate on first use once DNS points here.
 */
export async function checkWebmailSsl(domainHostname: string, options?: { custom?: string | null; timeoutMs?: number }): Promise<WebmailSslStatus> {
	const timeoutMs = options?.timeoutMs ?? 15_000;
	const hostname = webmailHostname(domainHostname, options?.custom);
	const url = `https://${hostname}`;
	let hasDns = false;
	try {
		const [v4, v6] = await Promise.all([queryDns(hostname, "A"), queryDns(hostname, "AAAA")]);
		hasDns = v4.length > 0 || v6.length > 0;
	} catch {
		// Fall through to the HTTPS check; DNS may still work through the local resolver.
	}
	try {
		const response = await fetch(`${url}/api/branding`, {
			signal: AbortSignal.timeout(timeoutMs),
			cache: "no-store",
			redirect: "manual",
		});
		if (response.ok) return { hostname, url, ssl: "active" };
		return { hostname, url, ssl: "error", reason: "http" };
	} catch {
		return { hostname, url, ssl: "pending", reason: hasDns ? "certificate" : "dns" };
	}
}
