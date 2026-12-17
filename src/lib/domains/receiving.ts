import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { domains } from "@/db/schema";
import { connectorReceivingPresence, findMailConnector, mailConnector } from "@/lib/mail-connectors/registry";
import { listMailProviders } from "@/lib/mail-connectors/providers";
import { readProviderState } from "@/lib/domains/provider-state";
import { assertMxChangeAllowed, republishMtaStsAfterMxChange } from "@/lib/deliverability/mta-sts-guard";
import type { DomainRow } from "@/lib/domains/types";

/** `none`, `smtp`, or the id of a receiving connector (`resend`, `ses`, `imap`, or any connector plugin). */
export type ReceivingProviderId = string;
export type ConfigurableReceiving = string;

/** A provider that fetches from a mailbox elsewhere never touches DNS or the MTA-STS policy. */
function leavesDnsAlone(provider: string): boolean {
	return provider === "imap" || findMailConnector(provider)?.dns === false;
}

export async function setupReceiving(
	env: AppEnv,
	domain: DomainRow,
	provider: ConfigurableReceiving,
	origin: string,
	options: { replaceMx: boolean },
): Promise<void> {
	if (leavesDnsAlone(provider)) {
		const { connector, host } = mailConnector(env, provider);
		await connector.receiving.setup(host, domain, origin, options);
		await getDb(env).update(domains).set({ status: "active" }).where(eq(domains.id, domain.id));
		return;
	}
	await assertMxChangeAllowed(env, domain);
	const { connector, host } = mailConnector(env, provider);
	await connector.receiving.setup(host, domain, origin, options);
	await republishMtaStsAfterMxChange(env, domain);
	await getDb(env).update(domains).set({ status: "active" }).where(eq(domains.id, domain.id));
}

export async function removeReceiving(env: AppEnv, domain: DomainRow, provider: ConfigurableReceiving): Promise<void> {
	if (leavesDnsAlone(provider)) {
		const { connector, host } = mailConnector(env, provider);
		await connector.receiving.remove(host, domain);
		return;
	}
	await assertMxChangeAllowed(env, domain);
	const { connector, host } = mailConnector(env, provider);
	await connector.receiving.remove(host, domain);
	await republishMtaStsAfterMxChange(env, domain);
}

/** Which providers have leftover receiving configuration (null = could not tell). */
export async function receivingPresence(env: AppEnv, domain: DomainRow): Promise<Record<ConfigurableReceiving, boolean | null>> {
	const [resend, ses, imap] = await Promise.all([
		readProviderState(env, domain, "resend-receiving-presence", () => connectorReceivingPresence(env, "resend", domain)),
		readProviderState(env, domain, "ses-receiving-presence", () => connectorReceivingPresence(env, "ses", domain)),
		connectorReceivingPresence(env, "imap", domain),
	]);
	const others = await Promise.all(listMailProviders()
		.filter((provider) => !provider.builtin && provider.receives)
		.map(async (provider) => [provider.id, await connectorReceivingPresence(env, provider.id, domain).catch(() => null)] as const));
	return { ...Object.fromEntries(others), resend, ses, imap };
}
