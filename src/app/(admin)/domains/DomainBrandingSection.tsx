"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus, Palette, RotateCcw } from "@/components/icons";
import { useBranding } from "@/components/branding-provider";
import { useLanguage } from "@/components/language-provider";
import { Badge, Button, Input, Label } from "@/design-system";
import { authFetch } from "@/lib/auth/client";

const BRANDING_ICON_ACCEPT = "image/png,image/jpeg,image/webp,image/gif";
const BRANDING_FAVICON_ACCEPT =
	".ico,.png,.svg,.webp,.jpg,.jpeg,.gif,image/x-icon,image/vnd.microsoft.icon,image/png,image/svg+xml,image/webp,image/jpeg,image/gif";

type Props = {
	domainId: string;
	hostname: string;
	webmailHostname?: string | null;
	brandAppName?: string | null;
	hasCustomIcon?: boolean;
	hasCustomFavicon?: boolean;
};

export default function DomainBrandingSection({
	domainId,
	hostname,
	webmailHostname,
	brandAppName: initialBrandAppName = null,
	hasCustomIcon: initialHasCustomIcon = false,
	hasCustomFavicon: initialHasCustomFavicon = false,
}: Props) {
	const { t } = useLanguage();
	const branding = useBranding();
	const [editing, setEditing] = useState(false);
	const [savedAppName, setSavedAppName] = useState(initialBrandAppName ?? "");
	const [savedCustomIcon, setSavedCustomIcon] = useState(initialHasCustomIcon);
	const [savedCustomFavicon, setSavedCustomFavicon] = useState(initialHasCustomFavicon);
	const [appName, setAppName] = useState(initialBrandAppName ?? "");
	const [icon, setIcon] = useState<File | null>(null);
	const [favicon, setFavicon] = useState<File | null>(null);
	const [iconPreview, setIconPreview] = useState<string | null>(null);
	const [faviconPreview, setFaviconPreview] = useState<string | null>(null);
	const [iconVersion, setIconVersion] = useState(0);
	const [saving, setSaving] = useState(false);
	const [status, setStatus] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	const iconInputRef = useRef<HTMLInputElement>(null);
	const faviconInputRef = useRef<HTMLInputElement>(null);
	const iconPreviewRef = useRef<string | null>(null);
	const faviconPreviewRef = useRef<string | null>(null);

	function updateIconPreview(url: string | null) {
		if (iconPreviewRef.current) URL.revokeObjectURL(iconPreviewRef.current);
		iconPreviewRef.current = url;
		setIconPreview(url);
	}

	function updateFaviconPreview(url: string | null) {
		if (faviconPreviewRef.current) URL.revokeObjectURL(faviconPreviewRef.current);
		faviconPreviewRef.current = url;
		setFaviconPreview(url);
	}

	useEffect(() => () => {
		if (iconPreviewRef.current) URL.revokeObjectURL(iconPreviewRef.current);
		if (faviconPreviewRef.current) URL.revokeObjectURL(faviconPreviewRef.current);
	}, []);

	const webmailHost =
		webmailHostname?.trim().toLowerCase().replace(/\.$/, "") ||
		`mail.${hostname.trim().toLowerCase().replace(/\.$/, "")}`;
	const isCustomized = Boolean(savedAppName.trim() || savedCustomIcon || savedCustomFavicon);

	const currentIconUrl =
		iconPreview ??
		(savedCustomIcon ? `/api/branding/icon?domainId=${encodeURIComponent(domainId)}&v=${iconVersion}` : "/icon-96.png");
	const currentFaviconUrl =
		faviconPreview ??
		(savedCustomFavicon || savedCustomIcon
			? `/api/branding/favicon?domainId=${encodeURIComponent(domainId)}&v=${iconVersion}`
			: "/icon-96.png");

	function clearFileSelections() {
		setIcon(null);
		setFavicon(null);
		updateIconPreview(null);
		updateFaviconPreview(null);
		if (iconInputRef.current) iconInputRef.current.value = "";
		if (faviconInputRef.current) faviconInputRef.current.value = "";
	}

	async function submit(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setSaving(true);
		setError(null);
		setStatus(null);
		try {
			const trimmed = appName.trim();
			const form = new FormData();
			form.set("domainId", domainId);
			form.set("appName", trimmed);
			if (icon) form.set("icon", icon, icon.name);
			if (favicon) form.set("favicon", favicon, favicon.name);
			const response = await authFetch("/api/branding", { method: "PUT", body: form });
			const data = (await response.json().catch(() => null)) as { error?: string } | null;
			if (!response.ok) throw new Error(data?.error ?? t("branding.saveFailed"));

			setSavedAppName(trimmed);
			if (icon) setSavedCustomIcon(true);
			if (favicon) setSavedCustomFavicon(true);
			clearFileSelections();
			setIconVersion(Date.now());
			setEditing(false);
			setStatus(t("branding.updated"));
			await branding.refreshBranding();
		} catch (saveError) {
			setError(saveError instanceof Error ? saveError.message : t("branding.saveFailed"));
		} finally {
			setSaving(false);
		}
	}

	async function resetToDefault() {
		setSaving(true);
		setError(null);
		setStatus(null);
		try {
			const form = new FormData();
			form.set("domainId", domainId);
			form.set("appName", "");
			form.set("resetIcon", "true");
			form.set("resetFavicon", "true");
			const response = await authFetch("/api/branding", { method: "PUT", body: form });
			const data = (await response.json().catch(() => null)) as { error?: string } | null;
			if (!response.ok) throw new Error(data?.error ?? t("branding.saveFailed"));

			setSavedAppName("");
			setAppName("");
			setSavedCustomIcon(false);
			setSavedCustomFavicon(false);
			clearFileSelections();
			setIconVersion(Date.now());
			setEditing(false);
			setStatus(t("branding.resetDone"));
			await branding.refreshBranding();
		} catch (resetError) {
			setError(resetError instanceof Error ? resetError.message : t("branding.saveFailed"));
		} finally {
			setSaving(false);
		}
	}

	return (
		<div className="mb-4 rounded-xl border border-line bg-surface-subtle px-4 py-3">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="flex min-w-0 items-center gap-3">
					<img src={savedCustomIcon ? currentIconUrl : currentFaviconUrl} alt="" className="h-8 w-8 shrink-0 rounded-lg object-contain" />
					<div className="min-w-0">
						<div className="flex items-center gap-2">
							<p className="text-sm font-medium text-fg">{t("branding.title")}</p>
							<Badge variant={isCustomized ? "success" : "secondary"}>
								{isCustomized ? t("branding.customized") : t("branding.inherited")}
							</Badge>
						</div>
						<p className="mt-0.5 truncate text-xs text-fg-muted">
							{savedAppName.trim() || t("branding.domainAppNamePlaceholder", { defaultName: branding.appName })}
						</p>
					</div>
				</div>
				{!editing && (
					<Button
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => {
							setAppName(savedAppName);
							setEditing(true);
							setError(null);
							setStatus(null);
						}}
					>
						<Palette className="h-4 w-4" />
						{t("branding.customize")}
					</Button>
				)}
			</div>

			{editing && (
				<form onSubmit={(event) => void submit(event)} className="mt-3 space-y-4 border-t border-line pt-3">
					<p className="text-xs text-fg-muted">
						{t("branding.domainScopeNote", { hostname, webmailHost })}
					</p>

					<div className="space-y-1.5">
						<Label htmlFor={`brand-name-${domainId}`}>{t("branding.appName")}</Label>
						<Input
							id={`brand-name-${domainId}`}
							value={appName}
							maxLength={60}
							onChange={(event) => setAppName(event.target.value)}
							placeholder={t("branding.domainAppNamePlaceholder", { defaultName: branding.appName })}
							className="bg-surface"
						/>
					</div>

					<div className="grid gap-3 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label>{t("branding.appIcon")}</Label>
							<Input
								ref={iconInputRef}
								type="file"
								accept={BRANDING_ICON_ACCEPT}
								className="hidden"
								onChange={(event) => {
									const file = event.target.files?.[0] ?? null;
									setIcon(file);
									updateIconPreview(file ? URL.createObjectURL(file) : null);
								}}
							/>
							<Button
								type="button"
								variant="outline"
								onClick={() => iconInputRef.current?.click()}
								className="h-auto w-full justify-start gap-3 rounded-xl border-dashed border-line-strong bg-surface p-3 text-left"
							>
								<img src={currentIconUrl} alt={t("branding.iconPreview")} className="h-10 w-10 shrink-0 rounded-lg object-cover" />
								<span className="min-w-0 text-xs font-normal text-fg-secondary">
									<ImagePlus className="mb-0.5 h-4 w-4" />
									<span className="block truncate">{t("branding.chooseImage")}</span>
									<span className="text-fg-muted">{t("branding.maxSize")}</span>
								</span>
							</Button>
						</div>

						<div className="space-y-1.5">
							<Label>{t("branding.favicon")}</Label>
							<Input
								ref={faviconInputRef}
								type="file"
								accept={BRANDING_FAVICON_ACCEPT}
								className="hidden"
								onChange={(event) => {
									const file = event.target.files?.[0] ?? null;
									setFavicon(file);
									updateFaviconPreview(file ? URL.createObjectURL(file) : null);
								}}
							/>
							<Button
								type="button"
								variant="outline"
								onClick={() => faviconInputRef.current?.click()}
								className="h-auto w-full justify-start gap-3 rounded-xl border-dashed border-line-strong bg-surface p-3 text-left"
							>
								<img src={currentFaviconUrl} alt={t("branding.faviconPreview")} className="h-10 w-10 shrink-0 rounded-lg object-contain" />
								<span className="min-w-0 text-xs font-normal text-fg-secondary">
									<ImagePlus className="mb-0.5 h-4 w-4" />
									<span className="block truncate">{t("branding.chooseFavicon")}</span>
									<span className="text-fg-muted">{t("branding.maxSize")}</span>
								</span>
							</Button>
						</div>
					</div>

					<div className="flex flex-wrap items-center gap-2">
						<Button type="submit" size="sm" disabled={saving}>
							{saving ? t("common.saving") : t("branding.save")}
						</Button>
						{isCustomized && (
							<Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => void resetToDefault()}>
								<RotateCcw className="h-3.5 w-3.5" />
								{t("branding.resetToDefault")}
							</Button>
						)}
						<Button
							type="button"
							variant="ghost"
							size="sm"
							disabled={saving}
							onClick={() => {
								setEditing(false);
								setAppName(savedAppName);
								clearFileSelections();
								setError(null);
							}}
						>
							{t("common.cancel")}
						</Button>
					</div>
				</form>
			)}

			{status && <p role="status" className="mt-2 text-xs text-fg-secondary">{status}</p>}
			{error && <p className="mt-2 text-xs text-danger">{error}</p>}
		</div>
	);
}
