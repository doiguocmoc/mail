import type { TranslationKey } from "@/lib/i18n/types";
import type { DomainPlatform, ProviderCopy } from "./types";

/** Assumed until the server answers: a Workers install, where every option exists. */
export const defaultPlatform: DomainPlatform = { runtime: "cloudflare", managesDns: true, mailer: "binding", relay: false };

/** Whether the "cloudflare" sending choice really goes through Cloudflare (and so needs its DKIM). */
export function sendsThroughCloudflare(platform: DomainPlatform): boolean {
	return platform.mailer === "binding" || platform.mailer === "api";
}

/** Whether the "cloudflare" sending choice can send anything here. */
export function canSendByDefault(platform: DomainPlatform): boolean {
	return platform.mailer !== "none";
}

/** Whether the "cloudflare" receiving choice can receive here: Vercel has no mail listener, only the relay Worker. */
export function canReceiveByDefault(platform: DomainPlatform): boolean {
	return platform.runtime !== "vercel" || platform.relay;
}

/** How the "cloudflare" sending choice reads on this installation. */
export function defaultSendingCopy(platform: DomainPlatform): ProviderCopy {
	if (platform.mailer === "smtp") return { titleKey: "domains.opt.smtpSend", descriptionKey: "domains.opt.smtpSendDesc" };
	if (platform.mailer === "none") return { titleKey: "domains.opt.smtpSend", descriptionKey: "domains.sendNotConfigured" };
	return { titleKey: "domains.opt.cfEmail", descriptionKey: "domains.opt.cfSendDesc" };
}

/**
 * How the default receiving choice reads on this installation. A self-hosted Node server receives with its own
 * SMTP listener (the "smtp" provider); Workers uses Email Routing; Vercel needs the relay Worker.
 */
export function defaultReceivingCopy(platform: DomainPlatform): ProviderCopy {
	if (platform.runtime === "node") return { titleKey: "domains.opt.smtpReceive", descriptionKey: "domains.opt.smtpReceiveDesc" };
	if (platform.runtime === "vercel" || platform.managesDns) return { titleKey: "domains.opt.relay", descriptionKey: "domains.opt.relayDesc" };
	if (platform.runtime === "cloudflare") return { titleKey: "domains.opt.cfRouting", descriptionKey: "domains.opt.cfRoutingDesc" };
	return { titleKey: "domains.opt.smtpReceive", descriptionKey: "domains.opt.smtpReceiveDesc" };
}

/** Provider id of the installation's default receiver. */
export function defaultReceivingProvider(platform: DomainPlatform): string {
	return platform.runtime === "node" ? "smtp" : "cloudflare";
}

/** Provider id of the installation's default sender. */
export function defaultSendingProvider(platform: DomainPlatform): string {
	if (platform.mailer === "none") return "none";
	return platform.mailer === "smtp" ? "smtp" : "cloudflare";
}

/** The hint under the add dialog's choice of the default sender. */
export function defaultSendingHint(platform: DomainPlatform): TranslationKey {
	if (platform.mailer === "binding" || (platform.mailer === "api" && platform.managesDns)) return "domains.sendHintCloudflare";
	return defaultSendingCopy(platform).descriptionKey;
}

/** The hint under the add dialog's choice of the default receiver. */
export function defaultReceivingHint(platform: DomainPlatform): TranslationKey {
	return platform.runtime === "cloudflare" ? "domains.receiveHintCloudflare" : defaultReceivingCopy(platform).descriptionKey;
}
