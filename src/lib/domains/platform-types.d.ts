/** `smtp` uses `SMTP_URL` or the SMTP plugin; `none` means outbound SMTP is not configured. */
export type PlatformMailer = "smtp" | "none";

export type DomainPlatform = {
	runtime: "node";
	/** DNS records are configured manually by the domain operator. */
	managesDns: boolean;
	mailer: PlatformMailer;
	/** `INBOUND_WEBHOOK_SECRET` is set for inbound webhooks. */
	relay: boolean;
};
