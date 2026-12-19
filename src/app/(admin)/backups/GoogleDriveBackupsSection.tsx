"use client";

import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleX, Cloud, Copy, ExternalLink, KeyRound, Play, RefreshCw, Save, Trash2 } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, confirmDestructive, Input, Label, Spinner } from "@/design-system";
import { copyTextToClipboard } from "@/lib/clipboard";
import type { BackupDriveTarget, BackupGoogleOAuth } from "./types";
import { deleteDriveTarget, formatBackupDate, googleDriveConnectUrl, saveGoogleClient, testDriveTarget, updateDriveTarget } from "./utils";

type Props = {
	driveTargets: BackupDriveTarget[];
	googleOAuth: BackupGoogleOAuth | undefined;
	onChanged: () => Promise<unknown> | void;
};

export function GoogleDriveBackupsSection({ driveTargets, googleOAuth, onChanged }: Props) {
	const { t } = useLanguage();
	const queryClient = useQueryClient();
	const [clientId, setClientId] = useState(googleOAuth?.clientId ?? "");
	const [clientSecret, setClientSecret] = useState("");
	const [oauthSaved, setOauthSaved] = useState(false);
	const [copied, setCopied] = useState(false);
	const [newName, setNewName] = useState("");
	const [newSubfolder, setNewSubfolder] = useState("LBK Mail Backups");
	const [actionError, setActionError] = useState<string | null>(null);
	const [oauthEditable, setOauthEditable] = useState(false);

	// The query loads after first render; sync Client ID whenever the saved value changes.
	useEffect(() => {
		setClientId(googleOAuth?.clientId ?? "");
	}, [googleOAuth?.clientId]);

	const saveClient = useMutation({
		mutationFn: () => saveGoogleClient({ clientId, clientSecret }),
		onSuccess: async () => {
			setClientSecret("");
			setOauthSaved(true);
			setActionError(null);
			await onChanged();
		},
		onError: (error) => setActionError(error instanceof Error ? error.message : t("backups.googleDrive.saveFailed")),
	});

	const toggleDrive = useMutation({
		mutationFn: (target: BackupDriveTarget) => updateDriveTarget(target.id, { enabled: !target.enabled }),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["backups"] }),
		onError: (error) => setActionError(error instanceof Error ? error.message : t("backups.googleDrive.saveFailed")),
	});

	const deleteDrive = useMutation({
		mutationFn: (id: string) => deleteDriveTarget(id),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["backups"] }),
		onError: (error) => setActionError(error instanceof Error ? error.message : t("backups.googleDrive.saveFailed")),
	});

	const testDrive = useMutation({
		mutationFn: (id: string) => testDriveTarget(id),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["backups"] }),
		onError: (error) => setActionError(error instanceof Error ? error.message : t("backups.googleDrive.testFailed")),
	});

	const redirectUri = googleOAuth?.redirectUri ?? "";
	const hasSavedOAuth = Boolean(googleOAuth?.clientId || googleOAuth?.hasClientSecret);
	const configured = Boolean(googleOAuth?.clientId && googleOAuth?.hasClientSecret && !googleOAuth?.decryptError);
	const canSaveOAuth = Boolean(clientId.trim() || clientSecret.trim() || hasSavedOAuth);
	const connectUrl = googleDriveConnectUrl({ name: newName, subfolder: newSubfolder });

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

	return (
		<Card className="rounded-3xl border-0 bg-white p-6">
			<CardHeader className="py-0">
				<div className="flex items-center gap-2">
					<Cloud className="h-5 w-5 text-neutral-500" />
					<CardTitle>{t("backups.googleDrive.title")}</CardTitle>
				</div>
				<CardDescription>{t("backups.googleDrive.description")}</CardDescription>
			</CardHeader>
			<CardContent className="space-y-5 pt-5">
				{/* OAuth app configuration */}
				<div className="rounded-2xl border border-neutral-200 p-4">
					<div className="mb-3 flex items-start justify-between gap-4">
						<div>
							<p className="text-sm font-medium text-neutral-900">{t("backups.googleDrive.oauthTitle")}</p>
							<p className="mt-1 text-xs text-neutral-500">{t("backups.googleDrive.oauthHint")}</p>
						</div>
						<Badge variant={configured ? "success" : "warning"} className="shrink-0 whitespace-nowrap">
							{configured ? t("backups.googleDrive.oauthConfigured") : t("backups.googleDrive.oauthNotConfigured")}
						</Badge>
					</div>
					<div className="grid gap-4">
						<div className="grid gap-1.5">
							<Label htmlFor="google-client-id">{t("backups.googleDrive.clientId")}</Label>
							<Input
								id="google-client-id"
								name="google-oauth-client-id"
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
							<Label htmlFor="google-client-secret">{t("backups.googleDrive.clientSecret")}</Label>
							<Input
								id="google-client-secret"
								name="google-oauth-client-secret"
								type="password"
								value={clientSecret}
								readOnly={!oauthEditable}
								onFocus={() => setOauthEditable(true)}
								onPointerDown={() => setOauthEditable(true)}
								onChange={(event) => {
									setClientSecret(event.target.value);
									setOauthSaved(false);
								}}
								placeholder={googleOAuth?.hasClientSecret ? t("backups.googleDrive.clientSecretSaved") : "GOCSPX-..."}
								autoComplete="new-password"
								data-lpignore="true"
								data-1p-ignore="true"
								data-form-type="other"
							/>
						</div>
						<div className="grid gap-1.5">
							<Label>{t("backups.googleDrive.redirectUri")}</Label>
							<div className="flex items-center gap-2">
								<code className="min-w-0 flex-1 truncate rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs text-neutral-700">{redirectUri}</code>
								<Button type="button" size="sm" variant="outline" onClick={() => void copyRedirectUri()}>
									<Copy className="h-4 w-4" />
									{copied ? t("common.copied") : t("common.copy")}
								</Button>
							</div>
							<p className="text-xs text-neutral-500">{t("backups.googleDrive.redirectUriHint")}</p>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<Button type="button" size="sm" onClick={() => saveClient.mutate()} disabled={saveClient.isPending || !canSaveOAuth}>
								<Save className="h-4 w-4" />
								{saveClient.isPending ? t("common.saving") : t("backups.googleDrive.saveOAuth")}
							</Button>
							{oauthSaved && (
								<span className="inline-flex items-center gap-1 text-xs text-neutral-500">
									<CheckCircle2 className="h-4 w-4 text-green-600" />
									{t("backups.googleDrive.oauthSaved")}
								</span>
							)}
							<a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline">
								<ExternalLink className="h-3.5 w-3.5" />
								{t("backups.googleDrive.openConsole")}
							</a>
						</div>
						{googleOAuth?.decryptError && (
							<p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
								{googleOAuth.decryptError}
							</p>
						)}
					</div>
				</div>

				{/* Add a Drive */}
				<div className="rounded-2xl border border-neutral-200 p-4">
					<p className="text-sm font-medium text-neutral-900">{t("backups.googleDrive.addTitle")}</p>
					<p className="mt-1 text-xs text-neutral-500">{t("backups.googleDrive.addHint")}</p>
					<div className="mt-3 grid gap-3 md:grid-cols-2">
						<div className="grid gap-1.5">
							<Label htmlFor="drive-name">{t("backups.googleDrive.nameLabel")}</Label>
							<Input id="drive-name" value={newName} onChange={(event) => setNewName(event.target.value)} placeholder={t("backups.googleDrive.namePlaceholder")} maxLength={120} />
						</div>
						<div className="grid gap-1.5">
							<Label htmlFor="drive-subfolder">{t("backups.googleDrive.subfolderLabel")}</Label>
							<Input id="drive-subfolder" value={newSubfolder} onChange={(event) => setNewSubfolder(event.target.value)} placeholder="LBK Mail Backups" maxLength={120} />
						</div>
					</div>
					<div className="mt-4 flex items-center gap-2">
						{configured ? (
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
						{!configured && <span className="text-xs text-neutral-500">{t("backups.googleDrive.connectNeedsOAuth")}</span>}
					</div>
				</div>

				{actionError && (
					<p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
						{actionError}
					</p>
				)}

				{/* Connected Drives */}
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
										{target.lastSyncedAt ? ` · ${t("backups.googleDrive.lastSync", { date: formatBackupDate(target.lastSyncedAt) })}` : ""}
									</p>
									{target.lastStatus === "error" && target.lastError && (
										<p className="mt-1 break-words text-xs text-red-700">{target.lastError}</p>
									)}
								</div>
								<div className="flex items-center gap-1">
									<Button type="button" size="sm" variant="outline" disabled={testDrive.isPending} onClick={() => testDrive.mutate(target.id)}>
										{testDrive.isPending && testDrive.variables === target.id ? <Spinner size="sm" /> : <RefreshCw className="h-4 w-4" />}
										{t("backups.googleDrive.testButton")}
									</Button>
									<Button type="button" size="sm" variant="outline" disabled={toggleDrive.isPending} onClick={() => toggleDrive.mutate(target)}>
										<Play className="h-4 w-4" />
										{target.enabled ? t("backups.googleDrive.disable") : t("backups.googleDrive.enable")}
									</Button>
									<Button type="button" size="sm" variant="ghost" disabled={deleteDrive.isPending} onClick={() => void removeTarget(target)} aria-label={t("backups.googleDrive.remove")}>
										<Trash2 className="h-4 w-4 text-red-600" />
									</Button>
								</div>
							</div>
						</div>
					))}
				</div>

				{driveTargets.some((target) => target.lastStatus === "error") && (
					<p className="flex items-center gap-2 text-xs text-red-700">
						<CircleX className="h-4 w-4" />
						{t("backups.googleDrive.someFailed")}
					</p>
				)}
			</CardContent>
		</Card>
	);
}
