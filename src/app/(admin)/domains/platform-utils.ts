import type { TranslationKey } from "@/lib/i18n/types";
import type { DomainPlatform, ProviderCopy } from "./types";

/** Default platform shape before the server responds: self-hosted Node with manual DNS. */
export const defaultPlatform: DomainPlatform = { runtime: "node", managesDns: false, mailer: "smtp", relay: false };

/** Whether the default sending choice can send anything here. */
export function canSendByDefault(platform: DomainPlatform): boolean {
	return platform.mailer !== "none";
}

/** Self-hosted Node receives mail via its built-in SMTP listener. */
export function canReceiveByDefault(_platform: DomainPlatform): boolean {
	return true;
}

/** How the default sending choice reads on this installation. */
export function defaultSendingCopy(platform: DomainPlatform): ProviderCopy {
	if (platform.mailer === "smtp") return { titleKey: "domains.opt.smtpSend", descriptionKey: "domains.opt.smtpSendDesc" };
	return { titleKey: "domains.opt.smtpSend", descriptionKey: "domains.sendNotConfigured" };
}

/** How the default receiving choice reads on this installation. */
export function defaultReceivingCopy(_platform: DomainPlatform): ProviderCopy {
	return { titleKey: "domains.opt.smtpReceive", descriptionKey: "domains.opt.smtpReceiveDesc" };
}

/** Provider id of the installation's default receiver. */
export function defaultReceivingProvider(_platform: DomainPlatform): string {
	return "smtp";
}

/** Provider id of the installation's default sender. */
export function defaultSendingProvider(platform: DomainPlatform): string {
	return platform.mailer === "none" ? "none" : "smtp";
}

/** The hint under the add dialog's choice of the default sender. */
export function defaultSendingHint(platform: DomainPlatform): TranslationKey {
	return defaultSendingCopy(platform).descriptionKey;
}

/** The hint under the add dialog's choice of the default receiver. */
export function defaultReceivingHint(platform: DomainPlatform): TranslationKey {
	return defaultReceivingCopy(platform).descriptionKey;
}
