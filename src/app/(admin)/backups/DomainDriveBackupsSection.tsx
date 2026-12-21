"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	CheckCircle2,
	ChevronDown,
	ChevronRight,
	Cloud,
	Copy,
	ExternalLink,
	Globe2,
	KeyRound,
	Play,
	RefreshCw,
	Save,
	Trash2,
} from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import {
	Badge,
	Button,
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
	confirmDestructive,
	Input,
	Label,
	Select,
	SkeletonRows,
	Spinner,
	Switch,
} from "@/design-system";
import { copyTextToClipboard } from "@/lib/clipboard";
import type { BackupDriveTarget, BackupScheduleType, DomainBackupSettings, DomainBackupSummary } from "./types";
import {
	deleteDomainDriveTarget,
	domainGoogleDriveConnectUrl,
	fetchDomainBackups,
	formatBackupDate,
	formatBackupSize,
	getStatusClass,
	saveDomainBackupSettings,
	saveDomainGoogleClient,
	startDomainBackup,
	testDomainDriveTarget,
	updateDomainDriveTarget,
	WEEKDAYS,
} from "./utils";

type DomainCardProps = {
	item: DomainBackupSummary;
	redirectUri: string;
	defaultExpanded: boolean;
	onChanged: () => Promise<unknown>;
};

function DomainBackupCard({ item, redirectUri, defaultExpanded, onChanged }: DomainCardProps) {
	const { t } = useLanguage();
	const { domain, driveTargets, googleOAuth } = item;
	const [expanded, setExpanded] = useState(defaultExpanded);
	const [settings, setSettings] = useState<DomainBackupSettings>(item.settings);
	const [maxText, setMaxText] = useState(item.settings.maxBackups === null ? "" : String(item.settings.maxBackups));
	const [newName, setNewName] = useState("");
	const [newSubfolder, setNewSubfolder] = useState(`LBK Mail Backups - ${domain.hostname}`);
	const [showOAuthForm, setShowOAuthForm] = useState(googleOAuth.mode === "domain" || !googleOAuth.configured);
	const [clientId, setClientId] = useState(googleOAuth.clientId);
	const [clientSecret, setClientSecret] = useState("");
	const [oauthSaved, setOauthSaved] = useState(false);
	const [oauthEditable, setOauthEditable] = useState(false);
	const [copied, setCopied] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);

	useEffect(() => {
		setSettings(item.settings);
		setMaxText(item.settings.maxBackups === null ? "" : String(item.settings.maxBackups));
	}, [item.settings]);

	useEffect(() => {
		setClientId(googleOAuth.clientId);
	}, [googleOAuth.clientId]);

	const enabledDriveCount = driveTargets.filter((target) => target.enabled).length;

	const saveSettings = useMutation({
		mutationFn: (next: DomainBackupSettings) =>
			saveDomainBackupSettings(domain.id, {
				enabled: next.enabled,
				scheduleType: next.scheduleType,
				scheduleValue: next.scheduleValue,
				maxBackups: next.maxBackups,
			}),
		onMutate: (next) => {
			setSettings(next);
			setError(null);
		},
		onSuccess: async () => {
			await onChanged();
		},
		onError: (err) => {
			setSettings(item.settings);
			setMaxText(item.settings.maxBackups === null ? "" : String(item.settings.maxBackups));
			setError(err instanceof Error ? err.message : t("backups.saveSettingsFailed"));
		},
	});

	const runNow = useMutation({
		mutationFn: () => startDomainBackup(domain.id),
		onSuccess: async (result) => {
			setError(null);
			setNotice(t("backups.domains.runSuccess", { file: result.filename, count: String(result.uploaded) }));
			await onChanged();
		},
		onError: async (err) => {
			setNotice(null);
			setError(err instanceof Error ? err.message : t("backups.operationFailed"));
			await onChanged();
		},
	});

	const saveOAuth = useMutation({
		mutationFn: () => saveDomainGoogleClient(domain.id, { clientId, clientSecret }),
		onSuccess: async () => {
			setClientSecret("");
			setOauthSaved(true);
			setError(null);
			await onChanged();
		},
		onError: (err) => setError(err instanceof Error ? err.message : t("backups.googleDrive.saveFailed")),
	});

	const toggleDrive = useMutation({
		mutationFn: (target: BackupDriveTarget) =>
			updateDomainDriveTarget(domain.id, target.id, { enabled: !target.enabled }),
		onSuccess: () => onChanged(),
		onError: (err) => setError(err instanceof Error ? err.message : t("backups.googleDrive.saveFailed")),
	});

	const testDrive = useMutation({
		mutationFn: (id: string) => testDomainDriveTarget(domain.id, id),
		onSuccess: () => onChanged(),
		onError: (err) => setError(err instanceof Error ? err.message : t("backups.googleDrive.testFailed")),
	});

	const deleteDrive = useMutation({
		mutationFn: (id: string) => deleteDomainDriveTarget(domain.id, id),
		onSuccess: () => onChanged(),
		onError: (err) => setError(err instanceof Error ? err.message : t("backups.googleDrive.saveFailed")),
	});

	async function copyRedirectUri() {
		try {
			await copyTextToClipboard(redirectUri);
			setCopied(true);
			window.setTimeout(() => setCopied(false), 2000);
		} catch {
			// ignore
		}
	}

	async function removeTarget(target: BackupDriveTarget) {
		if (!(await confirmDestructive(t("backups.googleDrive.removeConfirm", { name: target.name })))) return;
		deleteDrive.mutate(target.id);
	}

	const connectUrl = domainGoogleDriveConnectUrl(domain.id, { name: newName, subfolder: newSubfolder });
	const oauthBadgeText =
		googleOAuth.mode === "domain"
			? t("backups.domains.oauthModeDomain")
			: googleOAuth.mode === "system"
				? t("backups.domains.oauthModeSystem")
				: t("backups.googleDrive.oauthNotConfigured");
	const oauthBadgeVariant = googleOAuth.configured ? "success" : "warning";
	const hasOwnOAuth = Boolean(googleOAuth.clientId || googleOAuth.hasClientSecret);
	const canSaveOAuth = Boolean(clientId.trim() || clientSecret.trim() || hasOwnOAuth);

	return (
		<div className="rounded-2xl border border-neutral-200 bg-white">
			<div className="flex flex-wrap items-center justify-between gap-3 p-4">
				<button
					type="button"
					onClick={() => setExpanded((open) => !open)}
					className="flex min-w-0 flex-1 items-center gap-3 text-left"
				>
					<span className="text-neutral-500">
						{expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
					</span>
					<Globe2 className="h-4 w-4 shrink-0 text-neutral-500" />
					<div className="min-w-0 flex-1">
						<div className="flex flex-wrap items-center gap-2">
							<p className="truncate text-sm font-semibold text-neutral-900">{domain.hostname}</p>
							<Badge variant={enabledDriveCount > 0 ? "success" : "outline"}>
								{t("backups.domains.driveCount", { count: String(enabledDriveCount) })}
							</Badge>
							{settings.enabled && <Badge variant="outline">{t("backups.domains.autoOn")}</Badge>}
							{settings.lastStatus && (
								<Badge variant="outline" className={getStatusClass(settings.lastStatus)}>
									{t(`backups.status.${settings.lastStatus}`)}
								</Badge>
							)}
						</div>
						<p className="mt-0.5 truncate text-xs text-neutral-500">
							{settings.lastBackupAt
								? `${t("backups.domains.lastRun", { date: formatBackupDate(settings.lastBackupAt) })}${settings.lastSize ? ` · ${formatBackupSize(settings.lastSize)}` : ""}`
								: t("backups.domains.neverRun")}
						</p>
					</div>
				</button>
				<Button
					type="button"
					size="sm"
					disabled={runNow.isPending || enabledDriveCount === 0}
					onClick={() => runNow.mutate()}
				>
					{runNow.isPending ? <Spinner size="sm" /> : <Play className="h-4 w-4" />}
					{runNow.isPending ? t("backups.starting") : t("backups.domains.backUpNow")}
				</Button>
			</div>

			{expanded && (
				<div className="space-y-5 border-t border-neutral-100 p-4">
					{notice && (
						<p role="status" className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-xs text-green-700">
							{notice}
						</p>
					)}
					{error && (
						<p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
							{error}
						</p>
					)}
					{settings.lastStatus === "failed" && settings.lastError && (
						<p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
							{settings.lastError}
						</p>
					)}

					{/* Schedule and retention */}
					<div className="space-y-4 rounded-2xl border border-neutral-200 p-4">
						<div className="flex items-center justify-between gap-4">
							<div>
								<Label htmlFor={`domain-auto-${domain.id}`}>{t("backups.enableAutomatic")}</Label>
								<p className="mt-0.5 text-xs text-neutral-500">{t("backups.scheduleNote")}</p>
							</div>
							<Switch
								id={`domain-auto-${domain.id}`}
								checked={settings.enabled}
								disabled={saveSettings.isPending}
								onCheckedChange={(enabled) => saveSettings.mutate({ ...settings, enabled })}
							/>
						</div>

						{settings.enabled && (
							<div className="grid gap-3 border-t border-neutral-100 pt-3">
								<div className="flex items-center justify-between gap-4">
									<Label htmlFor={`domain-freq-${domain.id}`} className="flex-1">{t("backups.frequency")}</Label>
									<Select
										id={`domain-freq-${domain.id}`}
										value={settings.scheduleType}
										containerClassName="w-1/2 max-w-52 shrink-0 text-sm"
										disabled={saveSettings.isPending}
										onChange={(event) => {
											const scheduleType = event.target.value as BackupScheduleType;
											saveSettings.mutate({
												...settings,
												scheduleType,
												scheduleValue: scheduleType === "daily" ? null : 1,
											});
										}}
										className="px-3 py-2"
									>
										<option value="daily">{t("backups.daily")}</option>
										<option value="weekly">{t("backups.weekly")}</option>
										<option value="monthly">{t("backups.monthly")}</option>
									</Select>
								</div>
								{settings.scheduleType === "weekly" && (
									<div className="flex items-center justify-between gap-4">
										<Label htmlFor={`domain-weekday-${domain.id}`}>{t("backups.dayOfWeek")}</Label>
										<Select
											id={`domain-weekday-${domain.id}`}
											value={settings.scheduleValue ?? 1}
											containerClassName="w-1/2 max-w-52 shrink-0"
											disabled={saveSettings.isPending}
											onChange={(event) =>
												saveSettings.mutate({ ...settings, scheduleValue: Number(event.target.value) })
											}
											className="px-3 py-2 text-sm"
										>
											{WEEKDAYS.map((day) => (
												<option key={day.value} value={day.value}>
													{t(day.labelKey)}
												</option>
											))}
										</Select>
									</div>
								)}
								{settings.scheduleType === "monthly" && (
									<div className="flex items-center justify-between gap-4">
										<Label htmlFor={`domain-monthday-${domain.id}`}>{t("backups.dayOfMonth")}</Label>
										<Input
											id={`domain-monthday-${domain.id}`}
											type="number"
											min={1}
											max={28}
											className="w-1/2 max-w-52 shrink-0"
											value={settings.scheduleValue ?? 1}
											disabled={saveSettings.isPending}
											onChange={(event) =>
												setSettings({ ...settings, scheduleValue: Number(event.target.value) })
											}
											onBlur={(event) => {
												if (event.currentTarget.checkValidity()) saveSettings.mutate(settings);
												else setSettings({ ...settings, scheduleValue: item.settings.scheduleValue ?? 1 });
											}}
										/>
									</div>
								)}
							</div>
						)}

						<div className="flex flex-col gap-2 border-t border-neutral-100 pt-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
							<div className="min-w-0">
								<Label htmlFor={`domain-max-${domain.id}`}>{t("backups.maxBackups")}</Label>
								<p className="mt-0.5 text-xs text-neutral-500">{t("backups.domains.maxBackupsHint")}</p>
							</div>
							<Input
								id={`domain-max-${domain.id}`}
								type="number"
								min={1}
								max={3650}
								className="w-full max-w-52 shrink-0"
								placeholder={t("backups.maxBackupsUnlimited")}
								value={maxText}
								disabled={saveSettings.isPending}
								onChange={(event) => setMaxText(event.target.value)}
								onKeyDown={(event) => {
									if (event.key === "Enter") {
										event.preventDefault();
										event.currentTarget.blur();
									}
								}}
								onBlur={() => {
									const raw = maxText.trim();
									const nextMax = raw === "" ? null : Number(raw);
									if (nextMax === null || (Number.isInteger(nextMax) && nextMax >= 1 && nextMax <= 3650)) {
										if (nextMax !== (settings.maxBackups ?? null)) {
											saveSettings.mutate({ ...settings, maxBackups: nextMax });
										}
									} else {
										setMaxText(settings.maxBackups === null ? "" : String(settings.maxBackups));
									}
								}}
							/>
						</div>
					</div>

					{/* OAuth app selection (system default or per-domain override) */}
					<div className="rounded-2xl border border-neutral-200 p-4">
						<div className="flex flex-wrap items-start justify-between gap-3">
							<div className="min-w-0">
								<p className="text-sm font-medium text-neutral-900">{t("backups.googleDrive.oauthTitle")}</p>
								<p className="mt-1 text-xs text-neutral-500">
									{googleOAuth.mode === "system"
										? t("backups.domains.oauthSystemHint")
										: t("backups.domains.oauthCustomHint")}
								</p>
							</div>
							<div className="flex items-center gap-2">
								<Badge variant={oauthBadgeVariant} className="shrink-0 whitespace-nowrap">
									{oauthBadgeText}
								</Badge>
								<Button type="button" size="sm" variant="outline" onClick={() => setShowOAuthForm((open) => !open)}>
									{showOAuthForm ? t("backups.domains.hideOAuth") : t("backups.domains.customOAuth")}
								</Button>
							</div>
						</div>
						{showOAuthForm && (
							<div className="mt-4 grid gap-3 border-t border-neutral-100 pt-4">
								<div className="grid gap-1.5">
									<Label htmlFor={`domain-cid-${domain.id}`}>{t("backups.googleDrive.clientId")}</Label>
									<Input
										id={`domain-cid-${domain.id}`}
										value={clientId}
										readOnly={!oauthEditable}
										onFocus={() => setOauthEditable(true)}
										onPointerDown={() => setOauthEditable(true)}
										onChange={(event) => {
											setClientId(event.target.value);
											setOauthSaved(false);
										}}
										placeholder="xxxxxxxx.apps.googleusercontent.com"
										autoComplete="off"
										data-lpignore="true"
										data-1p-ignore="true"
										data-form-type="other"
									/>
								</div>
								<div className="grid gap-1.5">
									<Label htmlFor={`domain-csec-${domain.id}`}>{t("backups.googleDrive.clientSecret")}</Label>
									<Input
										id={`domain-csec-${domain.id}`}
										type="password"
										value={clientSecret}
										readOnly={!oauthEditable}
										onFocus={() => setOauthEditable(true)}
										onPointerDown={() => setOauthEditable(true)}
										onChange={(event) => {
											setClientSecret(event.target.value);
											setOauthSaved(false);
										}}
										placeholder={googleOAuth.hasClientSecret ? t("backups.googleDrive.clientSecretSaved") : "GOCSPX-..."}
										autoComplete="new-password"
										data-lpignore="true"
										data-1p-ignore="true"
										data-form-type="other"
									/>
								</div>
								<div className="grid gap-1.5">
									<Label>{t("backups.googleDrive.redirectUri")}</Label>
									<div className="flex items-center gap-2">
										<code className="min-w-0 flex-1 truncate rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs text-neutral-700">
											{redirectUri}
										</code>
										<Button type="button" size="sm" variant="outline" onClick={() => void copyRedirectUri()}>
											<Copy className="h-4 w-4" />
											{copied ? t("common.copied") : t("common.copy")}
										</Button>
									</div>
								</div>
								<div className="flex flex-wrap items-center gap-2">
									<Button type="button" size="sm" onClick={() => saveOAuth.mutate()} disabled={saveOAuth.isPending || !canSaveOAuth}>
										<Save className="h-4 w-4" />
										{saveOAuth.isPending ? t("common.saving") : t("backups.googleDrive.saveOAuth")}
									</Button>
									{oauthSaved && (
										<span className="inline-flex items-center gap-1 text-xs text-neutral-500">
											<CheckCircle2 className="h-4 w-4 text-green-600" />
											{t("backups.googleDrive.oauthSaved")}
										</span>
									)}
									<a
										href="https://console.cloud.google.com/apis/credentials"
										target="_blank"
										rel="noreferrer"
										className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline"
									>
										<ExternalLink className="h-3.5 w-3.5" />
										{t("backups.googleDrive.openConsole")}
									</a>
								</div>
								{googleOAuth.decryptError && (
									<p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
										{googleOAuth.decryptError}
									</p>
								)}
							</div>
						)}
					</div>

					{/* Add a Drive for this domain */}
					<div className="rounded-2xl border border-neutral-200 p-4">
						<p className="text-sm font-medium text-neutral-900">{t("backups.googleDrive.addTitle")}</p>
						<p className="mt-1 text-xs text-neutral-500">{t("backups.domains.addDriveHint", { domain: domain.hostname })}</p>
						<div className="mt-3 grid gap-3 md:grid-cols-2">
							<div className="grid gap-1.5">
								<Label htmlFor={`domain-drive-name-${domain.id}`}>{t("backups.googleDrive.nameLabel")}</Label>
								<Input
									id={`domain-drive-name-${domain.id}`}
									value={newName}
									onChange={(event) => setNewName(event.target.value)}
									placeholder={t("backups.googleDrive.namePlaceholder")}
									maxLength={120}
								/>
							</div>
							<div className="grid gap-1.5">
								<Label htmlFor={`domain-drive-folder-${domain.id}`}>{t("backups.googleDrive.subfolderLabel")}</Label>
								<Input
									id={`domain-drive-folder-${domain.id}`}
									value={newSubfolder}
									onChange={(event) => setNewSubfolder(event.target.value)}
									placeholder={`LBK Mail Backups - ${domain.hostname}`}
									maxLength={120}
								/>
							</div>
						</div>
						<div className="mt-4 flex flex-wrap items-center gap-2">
							{googleOAuth.configured ? (
								<Button type="button" asChild>
									<a href={connectUrl}>
										<KeyRound className="h-4 w-4" />
										{t("backups.googleDrive.connectButton")}
									</a>
								</Button>
							) : (
								<Button type="button" disabled title={t("backups.googleDrive.connectNeedsOAuth")}>
									<KeyRound className="h-4 w-4" />
									{t("backups.googleDrive.connectButton")}
								</Button>
							)}
							{!googleOAuth.configured && (
								<span className="text-xs text-neutral-500">{t("backups.googleDrive.connectNeedsOAuth")}</span>
							)}
						</div>
					</div>

					{/* Connected Drives for this domain */}
					<div className="space-y-2">
						<p className="text-sm font-medium text-neutral-900">{t("backups.googleDrive.connectedTitle")}</p>
						{driveTargets.length === 0 && <p className="text-sm text-neutral-500">{t("backups.googleDrive.none")}</p>}
						{driveTargets.map((target) => (
							<div key={target.id} className="rounded-2xl border border-neutral-200 p-4">
								<div className="flex flex-wrap items-start justify-between gap-3">
									<div className="min-w-0">
										<div className="flex items-center gap-2">
											<p className="truncate text-sm font-medium text-neutral-900">{target.name}</p>
											{target.lastStatus === "ok" && <Badge variant="success">{t("backups.googleDrive.statusOk")}</Badge>}
											{target.lastStatus === "error" && <Badge variant="warning">{t("backups.googleDrive.statusError")}</Badge>}
											{!target.enabled && <Badge variant="outline">{t("backups.googleDrive.disabled")}</Badge>}
										</div>
										<p className="mt-1 break-all text-xs text-neutral-500">
											{target.accountEmail ?? t("backups.googleDrive.unknownAccount")}
											{target.subfolder ? ` · ${target.subfolder}` : ""}
											{target.lastSyncedAt
												? ` · ${t("backups.googleDrive.lastSync", { date: formatBackupDate(target.lastSyncedAt) })}`
												: ""}
										</p>
										{target.lastStatus === "error" && target.lastError && (
											<p className="mt-1 break-words text-xs text-red-700">{target.lastError}</p>
										)}
									</div>
									<div className="flex items-center gap-1">
										<Button
											type="button"
											size="sm"
											variant="outline"
											disabled={testDrive.isPending}
											onClick={() => testDrive.mutate(target.id)}
										>
											{testDrive.isPending && testDrive.variables === target.id ? (
												<Spinner size="sm" />
											) : (
												<RefreshCw className="h-4 w-4" />
											)}
											{t("backups.googleDrive.testButton")}
										</Button>
										<Button
											type="button"
											size="sm"
											variant="outline"
											disabled={toggleDrive.isPending}
											onClick={() => toggleDrive.mutate(target)}
										>
											<Play className="h-4 w-4" />
											{target.enabled ? t("backups.googleDrive.disable") : t("backups.googleDrive.enable")}
										</Button>
										<Button
											type="button"
											size="sm"
											variant="ghost"
											disabled={deleteDrive.isPending}
											onClick={() => void removeTarget(target)}
											aria-label={t("backups.googleDrive.remove")}
										>
											<Trash2 className="h-4 w-4 text-red-600" />
										</Button>
									</div>
								</div>
							</div>
						))}
					</div>
				</div>
			)}
		</div>
	);
}

export function DomainDriveBackupsSection({ highlightDomainId }: { highlightDomainId?: string | null }) {
	const { t } = useLanguage();
	const queryClient = useQueryClient();
	const query = useQuery({
		queryKey: ["domain-backups"],
		queryFn: fetchDomainBackups,
	});

	const domains = query.data?.domains ?? [];
	const redirectUri = query.data?.redirectUri ?? "";
	const onChanged = () => queryClient.invalidateQueries({ queryKey: ["domain-backups"] });

	return (
		<Card className="rounded-3xl border-0 bg-white p-6">
			<CardHeader className="py-0">
				<div className="flex items-center gap-2">
					<Cloud className="h-5 w-5 text-neutral-500" />
					<CardTitle>{t("backups.domains.title")}</CardTitle>
				</div>
				<CardDescription>{t("backups.domains.description")}</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4 pt-5">
				{query.isLoading && <SkeletonRows count={2} />}
				{query.error && (
					<p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
						{query.error instanceof Error ? query.error.message : t("backups.operationFailed")}
					</p>
				)}
				{!query.isLoading && !query.error && domains.length === 0 && (
					<p className="text-sm text-neutral-500">{t("backups.domains.none")}</p>
				)}
				{domains.map((item) => (
					<DomainBackupCard
						key={item.domain.id}
						item={item}
						redirectUri={redirectUri}
						defaultExpanded={domains.length === 1 || highlightDomainId === item.domain.id}
						onChanged={onChanged}
					/>
				))}
			</CardContent>
		</Card>
	);
}
