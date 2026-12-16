"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { CheckCircle2, AlertTriangle, LoaderCircle } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";

type WebmailStatus = {
	hostname: string;
	url: string;
	ssl: "active" | "pending" | "error";
	reason?: "dns" | "certificate" | "http";
};

type Props = { domainId: string; hostname: string };

/** The domain's webmail address (https://mail.<domain>) with its HTTPS status and an install button. */
export default function DomainWebmailLink({ domainId, hostname }: Props) {
	const { t } = useLanguage();
	const fallbackHost = `mail.${hostname.toLowerCase()}`;
	const [status, setStatus] = useState<WebmailStatus>({ hostname: fallbackHost, url: `https://${fallbackHost}`, ssl: "pending" });
	const [loading, setLoading] = useState(true);
	const [installing, setInstalling] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let active = true;
		void fetch(`/api/domains/${domainId}/ssl`, { cache: "no-store" })
			.then(async (response) => {
				const data = (await response.json()) as WebmailStatus & { error?: string };
				if (!active) return;
				if (response.ok) setStatus(data);
				else setError(data.error ?? null);
			})
			.catch(() => undefined)
			.finally(() => { if (active) setLoading(false); });
		return () => { active = false; };
	}, [domainId]);

	async function installSsl() {
		setInstalling(true);
		setError(null);
		try {
			const response = await fetch(`/api/domains/${domainId}/ssl`, { method: "POST" });
			const data = (await response.json()) as WebmailStatus & { error?: string };
			if (!response.ok) throw new Error(data.error ?? t("domains.sslFailed"));
			setStatus(data);
		} catch (installError) {
			setError(installError instanceof Error ? installError.message : t("domains.sslFailed"));
		} finally {
			setInstalling(false);
		}
	}

	const active = status.ssl === "active";
	return (
		<div className="mb-4 rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="min-w-0">
					<p className="text-sm font-medium text-neutral-900">{t("domains.webmailLink")}</p>
					<a href={status.url} target="_blank" rel="noreferrer" className="break-all text-sm text-blue-600 hover:underline">{status.url}</a>
				</div>
				<div className="flex items-center gap-2">
					<span className={`flex items-center gap-1.5 text-xs ${active ? "text-green-700" : "text-amber-700"}`}>
						{loading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : active ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
						{loading ? t("domains.sslChecking") : active ? t("domains.sslActive") : t("domains.sslMissing")}
					</span>
					{!active && (
						<Button variant="outline" size="sm" disabled={installing} onClick={() => void installSsl()}>
							{installing ? t("domains.sslInstalling") : t("domains.installSsl")}
						</Button>
					)}
				</div>
			</div>
			{!active && !loading && !error && (
				<p className="mt-2 text-xs text-neutral-500">
					{t(status.reason === "dns" ? "domains.sslDnsHint" : "domains.sslFailed")}
				</p>
			)}
			{error && <p className="mt-2 text-xs text-red-600">{error}</p>}
		</div>
	);
}
