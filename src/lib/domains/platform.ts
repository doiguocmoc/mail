import type { DomainPlatform, PlatformMailer } from "@/lib/domains/platform-types";

/** Returns the outbound mailer mode configured for this installation. */
export function getPlatformMailer(env: AppEnv): PlatformMailer {
	const kind = (env.EMAIL as unknown as { kind?: "smtp" | "none" } | undefined)?.kind;
	return kind === "smtp" ? "smtp" : "none";
}

/** Self-hosted Node receives mail via its built-in SMTP listener. */
export function canPlatformReceiveByDefault(_env: AppEnv): boolean {
	return true;
}

/** What the Domains and setup pages need to know to offer only what this installation can do. */
export function getDomainPlatform(env: AppEnv): DomainPlatform {
	return {
		runtime: "node",
		managesDns: false,
		mailer: getPlatformMailer(env),
		relay: !!(env as { INBOUND_WEBHOOK_SECRET?: string }).INBOUND_WEBHOOK_SECRET?.trim(),
	};
}
