"use client";

import { useLanguage } from "@/components/language-provider";
import type { MailClientServerConfig } from "@/lib/mail-clients/config";
import { Field } from "./app-password-field";

/** Shows copy-ready IMAP/SMTP connection settings for Outlook, Thunderbird and Apple Mail. */
export function MailClientPanel({
	config,
	email,
	onCopy,
	copied,
}: {
	config: MailClientServerConfig;
	email: string;
	onCopy: (id: string, label: string, value: string) => void;
	copied: string | null;
}) {
	const { t } = useLanguage();
	return (
		<section aria-labelledby="mail-client-settings-title" className="space-y-3 rounded-xl border border-line bg-surface-muted/40 p-4">
			<div>
				<h3 id="mail-client-settings-title" className="text-sm font-semibold text-fg">
					{t("appPasswords.mailClient.title")}
				</h3>
				<p className="mt-1 text-xs text-fg-muted">
					{t("appPasswords.mailClient.description")}
				</p>
			</div>
			<div className="space-y-2">
				<Field id="mc-imap-host" label={t("appPasswords.mailClient.imapServer")} value={config.imapHost} onCopy={onCopy} copied={copied} />
				<Field id="mc-imap-port" label={t("appPasswords.mailClient.imapPort")} value={`${config.imapPort} (SSL/TLS)`} copyValue={String(config.imapPort)} onCopy={onCopy} copied={copied} mono />
				<Field id="mc-smtp-host" label={t("appPasswords.mailClient.smtpServer")} value={config.smtpHost} onCopy={onCopy} copied={copied} />
				<Field id="mc-smtp-port" label={t("appPasswords.mailClient.smtpPort")} value={`${config.smtpPort} (STARTTLS) / ${config.smtpsPort} (SSL/TLS)`} copyValue={String(config.smtpPort)} onCopy={onCopy} copied={copied} mono />
				<Field id="mc-username" label={t("emailClients.username")} value={email} onCopy={onCopy} copied={copied} />
			</div>
			<p className="text-xs text-fg-muted">{t("appPasswords.mailClient.passwordNote")}</p>
		</section>
	);
}
