"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CheckCircle2, AlertTriangle, LoaderCircle } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { authFetch } from "@/lib/auth/client";

type WebmailStatus = {
	hostname: string;
	url: string;
	ssl: "active" | "pending" | "error";
	reason?: "dns" | "certificate" | "http";
};

type Props = {
	domainId: string;
	hostname: string;
	webmailHostname?: string | null;
	webmailSslEnabled?: boolean;
	onHostnameSaved?: () => void | Promise<void>;
};

/** The domain's webmail address (default https://mail.<domain>) with SSL status, install button and custom hostname editor. */
export default function DomainWebmailLink({ domainId, hostname, webmailHostname, webmailSslEnabled = false, onHostnameSaved }: Props) {
	const { t } = useLanguage();
	const defaultHost = `mail.${hostname.toLowerCase()}`;
	const initialHost = webmailHostname?.trim().toLowerCase() || defaultHost;
	const [status, setStatus] = useState<WebmailStatus>({
		hostname: initialHost,
		url: `https://${initialHost}`,
		ssl: "pending",
		reason: webmailSslEnabled ? undefined : "dns",
	});
	const [loading, setLoading] = useState(Boolean(webmailSslEnabled));
	const [installing, setInstalling] = useState(false);
	const [editing, setEditing] = useState(false);
	const [saving, setSaving] = useState(false);
	const [hostInput, setHostInput] = useState(initialHost);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!webmailSslEnabled) {
			setLoading(false);
			return;
		}
		let active = true;
		setLoading(true);
		void authFetch(`/api/domains/${domainId}/ssl`, { cache: "no-store" })
			.then(async (response) => {
				const data = (await response.json().catch(() => null)) as (WebmailStatus & { error?: string }) | null;
				if (!active) return;
				if (response.ok && data) {
					setStatus(data);
					setHostInput(data.hostname);
				} else if (!response.ok) setError(data?.error ?? null);
			})
			.catch(() => undefined)
			.finally(() => { if (active) setLoading(false); });
		return () => { active = false; };
	}, [domainId, webmailSslEnabled]);

	async function installSsl() {
		setInstalling(true);
		setError(null);
		try {
			const response = await authFetch(`/api/domains/${domainId}/ssl`, { method: "POST" });
			const data = (await response.json().catch(() => null)) as (WebmailStatus & { error?: string }) | null;
			if (!response.ok || !data) throw new Error(data?.error ?? t("domains.sslFailed"));
			setStatus(data);
		} catch (installError) {
			setError(installError instanceof Error ? installError.message : t("domains.sslFailed"));
		} finally {
			setInstalling(false);
		}
	}

	async function saveHostname(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setSaving(true);
		setError(null);
		try {
			const response = await authFetch(`/api/domains/${domainId}/ssl`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ hostname: hostInput.trim() }),
			});
			const data = (await response.json().catch(() => null)) as (WebmailStatus & { error?: string }) | null;
			if (!response.ok || !data) throw new Error(data?.error ?? t("domains.webmailHostInvalid"));
			setStatus(data);
			setHostInput(data.hostname);
			setEditing(false);
			void onHostnameSaved?.();
		} catch (saveError) {
			setError(saveError instanceof Error ? saveError.message : t("domains.webmailHostInvalid"));
		} finally {
			setSaving(false);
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
				<div className="flex flex-wrap items-center gap-2">
					<span className={`flex items-center gap-1.5 text-xs ${active ? "text-green-700" : "text-amber-700"}`}>
						{loading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : active ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
						{loading ? t("domains.sslChecking") : active ? t("domains.sslActive") : t("domains.sslMissing")}
					</span>
					{!active && (
						<Button variant="outline" size="sm" disabled={installing} onClick={() => void installSsl()}>
							{installing ? t("domains.sslInstalling") : t("domains.installSsl")}
						</Button>
					)}
					{!editing && (
						<Button variant="ghost" size="sm" onClick={() => { setHostInput(status.hostname); setEditing(true); setError(null); }}>
							{t("domains.webmailCustomize")}
						</Button>
					)}
				</div>
			</div>
			{!active && !loading && !error && (
				<p className="mt-2 text-xs text-neutral-500">
					{t(status.reason === "dns" ? "domains.sslDnsHint" : "domains.sslFailed", { domain: hostname })}
				</p>
			)}
			{editing && (
				<form onSubmit={(event) => void saveHostname(event)} className="mt-3 space-y-2 border-t border-neutral-200 pt-3">
					<Label htmlFor={`webmail-host-${domainId}`}>{t("domains.webmailHostLabel")}</Label>
					<div className="flex flex-wrap items-center gap-2">
						<Input
							id={`webmail-host-${domainId}`}
							value={hostInput}
							onChange={(event) => setHostInput(event.target.value)}
							placeholder={`webmail.${hostname}`}
							className="min-w-0 flex-1 bg-white"
						/>
						<Button type="submit" size="sm" disabled={saving}>{saving ? t("common.saving") : t("common.save")}</Button>
						<Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => { setEditing(false); setHostInput(status.hostname); setError(null); }}>
							{t("common.cancel")}
						</Button>
					</div>
					<p className="text-xs text-neutral-500">{t("domains.webmailHostHint", { domain: hostname })}</p>
				</form>
			)}
			{error && <p className="mt-2 text-xs text-red-600">{error}</p>}
		</div>
	);
}
