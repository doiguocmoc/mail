import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cloudflare";
import { isAllowedPublicHostname } from "@/lib/domains/public-hosts";

/** Caddy's On-Demand TLS `ask` endpoint: only hostnames configured on this install get a certificate. */
export async function GET(request: Request) {
	const hostname = new URL(request.url).searchParams.get("domain") ?? "";
	if (!hostname.trim()) return NextResponse.json({ error: "domain is required" }, { status: 400 });
	try {
		if (await isAllowedPublicHostname(getEnv(), hostname)) return NextResponse.json({ ok: true });
		return NextResponse.json({ error: "Domain not configured" }, { status: 404 });
	} catch {
		return NextResponse.json({ error: "Could not check the domain" }, { status: 500 });
	}
}
