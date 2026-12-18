"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus, Palette, RotateCcw } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { useBranding } from "@/components/branding-provider";
import {
	Badge,
	Button,
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
	Input,
	Label,
	Select,
} from "@/design-system";
import type { BrandingManageResponse } from "./types";
import { BRANDING_ICON_ACCEPT, fetchManageBranding, saveBranding } from "./utils";

export default function BrandingPage() {
	const { t } = useLanguage();
	const branding = useBranding();
	const [manage, setManage] = useState<BrandingManageResponse | null>(null);
	const [selectedScope, setSelectedScope] = useState<string>("");
	const [appName, setAppName] = useState(branding.appName);
	const [icon, setIcon] = useState<File | null>(null);
	const [preview, setPreview] = useState<string | null>(null);
	const [iconVersion, setIconVersion] = useState(0);
	const [status, setStatus] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);
	const previewRef = useRef<string | null>(null);

	const setPreviewUrl = useCallback((url: string | null) => {
		if (previewRef.current) URL.revokeObjectURL(previewRef.current);
		previewRef.current = url;
		setPreview(url);
	}, []);

	const syncFormForScope = useCallback(
		(data: BrandingManageResponse, scope: string) => {
			if (!scope) {
				setAppName(data.defaultBranding.appName);
				return;
			}
			const domain = data.domains.find((item) => item.id === scope);
			setAppName(domain?.brandAppName ?? "");
		},
		[],
	);

	const loadManage = useCallback(async (preferredScope?: string) => {
		setLoading(true);
		try {
			const data = await fetchManageBranding();
			setManage(data);
			setSelectedScope((current) => {
				const candidate = preferredScope !== undefined ? preferredScope : current;
				if (candidate === "" && data.canEditDefault) {
					syncFormForScope(data, "");
					return "";
				}
				if (candidate && data.domains.some((item) => item.id === candidate)) {
					syncFormForScope(data, candidate);
					return candidate;
				}
				const fallback = data.canEditDefault ? "" : (data.domains[0]?.id ?? "");
				syncFormForScope(data, fallback);
				return fallback;
			});
		} catch (error) {
			setStatus(error instanceof Error ? error.message : t("branding.saveFailed"));
		} finally {
			setLoading(false);
		}
	}, [syncFormForScope, t]);

	useEffect(() => {
		void loadManage();
	}, [loadManage]);

	// Free the preview's object URL when leaving the page.
	useEffect(() => () => {
		if (previewRef.current) URL.revokeObjectURL(previewRef.current);
	}, []);

	function pickIcon(file: File | null) {
		setIcon(file);
		setPreviewUrl(file ? URL.createObjectURL(file) : null);
	}

	function handleScopeChange(nextScope: string) {
		setSelectedScope(nextScope);
		setIcon(null);
		setPreviewUrl(null);
		setStatus(null);
		if (inputRef.current) inputRef.current.value = "";
		if (manage) syncFormForScope(manage, nextScope);
	}

	const selectedDomain = useMemo(
		() => (selectedScope ? manage?.domains.find((item) => item.id === selectedScope) ?? null : null),
		[manage, selectedScope],
	);

	const isDefaultScope = !selectedScope;
	const hasDomainCustomization = Boolean(selectedDomain?.brandAppName || selectedDomain?.hasCustomIcon);

	const currentIconUrl = useMemo(() => {
		if (preview) return preview;
		if (selectedDomain) {
			return selectedDomain.effectiveHasCustomIcon
				? `/api/branding/icon?domainId=${encodeURIComponent(selectedDomain.id)}&v=${iconVersion}`
				: "/icon-96.png";
		}
		if (manage) {
			return manage.defaultBranding.hasCustomIcon ? `/api/branding/icon?v=${iconVersion}` : "/icon-96.png";
		}
		return branding.iconUrl;
	}, [branding.iconUrl, iconVersion, manage, preview, selectedDomain]);

	async function submit(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setSaving(true);
		setStatus(null);
		try {
			await saveBranding({
				domainId: selectedScope || null,
				appName: appName.trim(),
				icon,
			});
			await Promise.all([loadManage(selectedScope), branding.refreshBranding()]);
			setIcon(null);
			setPreviewUrl(null);
			setIconVersion(Date.now());
			if (inputRef.current) inputRef.current.value = "";
			setStatus(t("branding.updated"));
		} catch (error) {
			setStatus(error instanceof Error ? error.message : t("branding.saveFailed"));
		} finally {
			setSaving(false);
		}
	}

	async function resetDomainBranding() {
		if (!selectedDomain) return;
		setSaving(true);
		setStatus(null);
		try {
			await saveBranding({
				domainId: selectedDomain.id,
				appName: "",
				resetIcon: true,
			});
			await Promise.all([loadManage(selectedDomain.id), branding.refreshBranding()]);
			setIcon(null);
			setPreviewUrl(null);
			setIconVersion(Date.now());
			if (inputRef.current) inputRef.current.value = "";
			setStatus(t("branding.resetDone"));
		} catch (error) {
			setStatus(error instanceof Error ? error.message : t("branding.saveFailed"));
		} finally {
			setSaving(false);
		}
	}

	const canRenderForm = !loading && manage && (manage.canEditDefault || manage.domains.length > 0);

	return (
		<div className="space-y-6">
			<div>
				<h1 className="text-2xl md:text-3xl font-medium text-fg">{t("branding.title")}</h1>
				<p className="mt-2 text-sm text-fg-muted">{t("branding.description")}</p>
			</div>
			<Card className="rounded-3xl border-0 bg-surface p-6">
				<CardHeader className="py-0">
					<CardTitle className="flex items-center gap-2"><Palette className="h-5 w-5" />{t("branding.identity")}</CardTitle>
					<CardDescription>{t("branding.faviconNote")}</CardDescription>
				</CardHeader>
				<CardContent className="pt-6">
					{loading && <p className="text-sm text-fg-muted">{t("common.loading")}</p>}
					{!loading && manage && !manage.canEditDefault && manage.domains.length === 0 && (
						<p className="text-sm text-fg-muted">{t("branding.noDomains")}</p>
					)}
					{canRenderForm && (
						<form onSubmit={submit} className="space-y-6">
							<div className="space-y-2">
								<div className="flex items-center justify-between gap-2">
									<Label htmlFor="brandingScope">{t("branding.scope")}</Label>
									{selectedDomain && (
										<Badge variant={hasDomainCustomization ? "success" : "secondary"}>
											{hasDomainCustomization ? t("branding.customized") : t("branding.inherited")}
										</Badge>
									)}
								</div>
								<Select
									id="brandingScope"
									value={selectedScope}
									onChange={(event) => handleScopeChange(event.target.value)}
									disabled={saving}
								>
									{manage.canEditDefault && (
										<option value="">{t("branding.defaultScope")}</option>
									)}
									{manage.domains.map((domain) => {
										const customized = Boolean(domain.brandAppName || domain.hasCustomIcon);
										const statusLabel = customized ? t("branding.customized") : t("branding.inherited");
										return (
											<option key={domain.id} value={domain.id}>
												{`${domain.hostname} (${domain.webmailHostname}) — ${statusLabel}`}
											</option>
										);
									})}
								</Select>
								<p className="text-xs text-fg-muted">
									{selectedDomain
										? t("branding.domainScopeNote", {
											hostname: selectedDomain.hostname,
											webmailHost: selectedDomain.webmailHostname,
										})
										: t("branding.defaultScopeNote")}
								</p>
							</div>

							<div className="space-y-2">
								<Label htmlFor="appName">{t("branding.appName")}</Label>
								<Input
									id="appName"
									value={appName}
									maxLength={60}
									onChange={(event) => setAppName(event.target.value)}
									placeholder={
										selectedDomain
											? t("branding.domainAppNamePlaceholder", { defaultName: manage.defaultBranding.appName })
											: undefined
									}
									required={isDefaultScope}
								/>
							</div>

							<div className="space-y-2">
								<Label>{t("branding.appIcon")}</Label>
								<Input
									ref={inputRef}
									type="file"
									accept={BRANDING_ICON_ACCEPT}
									className="hidden"
									onChange={(event) => pickIcon(event.target.files?.[0] ?? null)}
								/>
								<Button
									type="button"
									variant="outline"
									onClick={() => inputRef.current?.click()}
									className="h-auto w-full justify-start gap-4 rounded-2xl border-dashed border-line-strong p-4 text-left"
								>
									<img src={currentIconUrl} alt={t("branding.iconPreview")} className="h-16 w-16 shrink-0 rounded-2xl object-cover" />
									<span className="text-sm font-normal text-fg-secondary">
										<ImagePlus className="mb-1 h-5 w-5" />
										{t("branding.chooseImage")}
										<br />
										<span className="text-xs text-fg-muted">{t("branding.maxSize")}</span>
									</span>
								</Button>
							</div>

							{status && <p role="status" className="text-sm text-fg-secondary">{status}</p>}

							<div className="flex flex-wrap items-center gap-3">
								<Button type="submit" disabled={saving || (isDefaultScope && !appName.trim())}>
									{saving ? t("common.saving") : t("branding.save")}
								</Button>
								{selectedDomain && hasDomainCustomization && (
									<Button type="button" variant="outline" disabled={saving} onClick={resetDomainBranding}>
										<RotateCcw className="h-4 w-4" />
										{t("branding.resetToDefault")}
									</Button>
								)}
							</div>
						</form>
					)}
				</CardContent>
			</Card>
		</div>
	);
}
