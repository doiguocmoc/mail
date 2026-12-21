import { NextResponse } from "next/server";
import { getEnv } from "@/lib/env";
import { requireUser } from "@/lib/auth/cookies";
import { getDomainForUser } from "@/lib/domains/service";
import { clearProviderStates } from "@/lib/domains/provider-state";
import { getDomainDnsView, isDomainDnsReady } from "@/lib/domains/dns-view";
import { getDomainSetupSnapshot } from "@/lib/domains/setup-snapshot";
import { isPrimaryAdmin } from "@/lib/auth/admin";
import { getDb } from "@/db";
import { countDomainEmails } from "@/lib/domains/email-limit";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
	const { id } = await params;
	const env = getEnv();
	const user = await requireUser(env, request);
	const domain = await getDomainForUser(env, user.id, id);
	if (!domain) return NextResponse.json({ error: "Not found" }, { status: 404 });

	// An explicit recheck also forgets what Resend and SES last answered.
	if (new URL(request.url).searchParams.get("providers") === "recheck") await clearProviderStates(env, domain.id);

	try {
		// The last check is served until the caller asks for a new one.
		const saved = new URL(request.url).searchParams.get("recheck") !== "true";
		const dns = await getDomainDnsView(env, domain, { saved });
		if (!saved) await isDomainDnsReady(env, domain);
		// Optional: without it the setup sections load on their own.
		const [setup, mailboxCount] = await Promise.all([
			getDomainSetupSnapshot(env, domain, isPrimaryAdmin(user)).catch(() => undefined),
			countDomainEmails(getDb(env), domain.id).catch(() => 0),
		]);
		return NextResponse.json({
			domain: { ...domain, sendingEnabled: dns.sendingEnabled, mailboxCount },
			dns: { ...dns, setup },
		});
	} catch (err) {
		const message = err instanceof Error ? err.message : "Failed to fetch DNS";
		return NextResponse.json({ error: message }, { status: 500 });
	}
}
