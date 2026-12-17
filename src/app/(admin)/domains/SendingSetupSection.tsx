"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { confirmDestructive } from "@/components/ui/confirm-dialog";
import { useLanguage } from "@/components/language-provider";
import type { TranslationKey } from "@/lib/i18n/types";
import { requestJson } from "./api";
import ProviderSection from "./ProviderSection";
import ResendDomainSection from "./ResendDomainSection";
import SesSendingConfig from "./SesSendingConfig";
import EnvProviderStatus from "./EnvProviderStatus";
import ConnectorProviderPanel from "./ConnectorProviderPanel";
import { pluginProviders, useMailProviders } from "./use-mail-providers";
import { defaultSendingProvider } from "./platform-utils";
import type { Domain, DomainPlatform, SendingProvider } from "./types";

type Option = Exclude<SendingProvider, "none">;
type Present = Record<Option, boolean | null>;

const OPTIONS: { id: Option; titleKey: TranslationKey; descriptionKey: TranslationKey }[] = [
	{ id: "smtp", titleKey: "domains.providerSmtp", descriptionKey: "domains.opt.smtpServerSendDesc" },
	{ id: "resend", titleKey: "domains.providerResend", descriptionKey: "domains.opt.resendSendDesc" },
	{ id: "ses", titleKey: "domains.providerSes", descriptionKey: "domains.opt.sesSendDesc" },
];

type Props = {
	domain: Domain;
	platform: DomainPlatform;
	onChange?: (provider: SendingProvider) => void;
	busy?: boolean;
	message?: string | null;
};

type PresenceResponse = Partial<Present> & { resendStatus?: string | null; sesVerified?: boolean | null };

export default function SendingSetupSection({ domain, platform, onChange, busy, message }: Props) {
	const { t } = useLanguage();
	const queryClient = useQueryClient();
	const [present, setPresent] = useState<Present>({ resend: null, ses: null, smtp: null });
	const [resendStatus, setResendStatus] = useState<string | null>(null);
	const [sesStatus, setSesStatus] = useState<string | null>(null);
	const [smtpOk, setSmtpOk] = useState<boolean | null>(null);
	const [reload, setReload] = useState(0);
	const [removing, setRemoving] = useState<Option | null>(null);
	const [error, setError] = useState("");
	const [pluginOk, setPluginOk] = useState<Record<string, boolean | null>>({});
	const mailProviders = useMailProviders();
	const extras = pluginProviders(mailProviders, "sending");

	useEffect(() => {
		let active = true;
		requestJson<PresenceResponse>(`/api/domains/${domain.id}/sending`, "GET")
			.then((data) => {
				if (!active) return;
				setPresent({ resend: data.resend ?? null, ses: data.ses ?? null, smtp: null });
				setResendStatus(data.resendStatus ?? null);
				setSesStatus(data.sesVerified === null || data.sesVerified === undefined ? null : data.sesVerified ? "verified" : "pending");
			})
			.catch(() => { if (active) setPresent({ resend: null, ses: null, smtp: null }); });
		return () => { active = false; };
	}, [domain.id, domain.sendingProvider, reload]);

	useEffect(() => {
		void queryClient.invalidateQueries({ queryKey: ["sending-status", domain.id] });
	}, [queryClient, domain.id, resendStatus, sesStatus]);

	async function cleanUp(option: Option, title: string) {
		if (!await confirmDestructive(t("domains.removeSendingConfirm", { title, host: domain.hostname }))) return;
		setRemoving(option);
		setError("");
		try {
			await requestJson(`/api/domains/${domain.id}/sending`, "DELETE", { target: option });
			setReload((value) => value + 1);
		} catch (err) {
			setError(err instanceof Error ? err.message : t("domains.removeConfigFailed"));
		} finally { setRemoving(null); }
	}

	const okFor = (option: Option): boolean | null =>
		pluginOk[option] !== undefined ? pluginOk[option]
		: option === "resend" ? (resendStatus === null ? null : resendStatus === "verified")
		: option === "smtp" ? smtpOk
		: (sesStatus === null ? null : sesStatus === "verified");

	const extra = extras.find((provider) => provider.id === domain.sendingProvider);
	const selected: Option | undefined = OPTIONS.find((option) => option.id === domain.sendingProvider)?.id ?? extra?.id;
	const availableBuiltin = new Set(mailProviders.map((provider) => provider.id));
	const defaultSending = defaultSendingProvider(platform);
	const choices = OPTIONS.filter((option) => availableBuiltin.has(option.id) || option.id === selected || (option.id === defaultSending && defaultSending !== "none"));

	return (
		<ProviderSection<Option>
			title={t("domains.sendingEmail")}
			hint={selected ? t("domains.sendingChoose") : t("domains.sendingNoneSelected")}
			ok={selected ? okFor(selected) : null}
			value={domain.sendingProvider}
			options={[
				...choices.map((option) => ({ id: option.id, title: t(option.titleKey), description: t(option.descriptionKey) })),
				...extras.map((provider) => ({ id: provider.id, title: provider.name, description: provider.description ?? "" })),
			]}
			disabled={busy}
			onChange={(provider) => onChange?.(provider)}
			error={message || error}
			key={domain.id}
			storageKey={`${domain.id}:sending`}
			cleanups={OPTIONS.filter((option) => option.id !== selected && present[option.id]).map((option) => ({
				title: t(option.titleKey),
				busy: removing === option.id,
				disabled: removing !== null,
				onClick: () => void cleanUp(option.id, t(option.titleKey)),
			}))}
		>
			{selected === "resend" ? <ResendDomainSection key={domain.id} domainId={domain.id} hostname={domain.hostname} onStatus={setResendStatus} />
				: selected === "ses" ? <SesSendingConfig key={domain.id} domainId={domain.id} hostname={domain.hostname} onStatus={setSesStatus} />
				: selected === "smtp" ? <EnvProviderStatus key={domain.id} url={`/api/domains/${domain.id}/smtp-check`} hint={t("domains.smtpServerHint")} onStatus={setSmtpOk} />
				: extra ? <ConnectorProviderPanel key={`${domain.id}:${extra.id}`} domainId={domain.id} provider={extra.id} direction="sending" hint={extra.description ?? extra.name} onStatus={(value) => setPluginOk((current) => current[extra.id] === value ? current : { ...current, [extra.id]: value })} />
				: null}
		</ProviderSection>
	);
}
