"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { useLanguage } from "@/components/language-provider";
import {
	Alert,
	Badge,
	Button,
	confirmDestructive,
	Input,
	PageHeader,
	Section,
	SectionGroup,
	Select,
	SettingRow,
} from "@/design-system";
import type { PublicSmtpSettings, SmtpSecurity } from "@/lib/smtp-settings";
import { loadSmtpSettings, resetSmtpSettings, saveSmtpSettings, testSmtpConnection } from "./utils";

const DEFAULT_PORTS: Record<SmtpSecurity, number> = {
	tls: 465,
	starttls: 587,
	none: 25,
};

export default function SmtpSettingsPage() {
	const { t } = useLanguage();
	const [settings, setSettings] = useState<PublicSmtpSettings | null>(null);
	const [host, setHost] = useState("");
	const [portText, setPortText] = useState("587");
	const [security, setSecurity] = useState<SmtpSecurity>("starttls");
	const [username, setUsername] = useState("");
	const [password, setPassword] = useState("");
	const [clearPassword, setClearPassword] = useState(false);
	const [smtpUrl, setSmtpUrl] = useState("");
	const [loaded, setLoaded] = useState(false);
	const [saving, setSaving] = useState(false);
	const [testing, setTesting] = useState(false);
	const [resetting, setResetting] = useState(false);
	const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

	function applyLoaded(next: PublicSmtpSettings) {
		setSettings(next);
		setHost(next.host);
		setSecurity(next.security);
		setPortText(next.port !== null ? String(next.port) : "");
		setUsername(next.username);
		setPassword("");
		setClearPassword(false);
		setSmtpUrl(next.smtpUrl);
	}

	useEffect(() => {
		let active = true;
		void loadSmtpSettings()
			.then((data) => {
				if (!active) return;
				applyLoaded(data);
				setLoaded(true);
			})
			.catch((error) => {
				if (active) toast.error(error instanceof Error ? error.message : t("smtpSettings.loadFailed"));
			});
		return () => {
			active = false;
		};
	}, [t]);

	function handleSecurityChange(nextSecurity: SmtpSecurity) {
		const prevDefault = String(DEFAULT_PORTS[security]);
		setSecurity(nextSecurity);
		if (!portText.trim() || portText.trim() === prevDefault) {
			setPortText(String(DEFAULT_PORTS[nextSecurity]));
		}
		setTestResult(null);
	}

	function parsedPort(): number | null | "invalid" {
		const raw = portText.trim();
		if (!raw) return null;
		const num = Number(raw);
		if (!Number.isInteger(num) || num < 1 || num > 65535) return "invalid";
		return num;
	}

	async function handleSave(event: React.FormEvent) {
		event.preventDefault();
		const port = parsedPort();
		if (port === "invalid") {
			toast.error(t("smtpSettings.invalidPort"));
			return;
		}
		setSaving(true);
		setTestResult(null);
		try {
			const updated = await saveSmtpSettings({
				host: host.trim(),
				port,
				security,
				username: username.trim(),
				...(password ? { password } : {}),
				clearPassword,
				smtpUrl: smtpUrl.trim(),
			});
			applyLoaded(updated);
			toast.success(t("smtpSettings.saved"));
		} catch (error) {
			toast.error(error instanceof Error ? error.message : t("smtpSettings.saveFailed"));
		} finally {
			setSaving(false);
		}
	}

	async function handleTest() {
		const port = parsedPort();
		if (port === "invalid") {
			toast.error(t("smtpSettings.invalidPort"));
			return;
		}
		if (!host.trim()) {
			toast.error(t("smtpSettings.hostRequired"));
			return;
		}
		setTesting(true);
		setTestResult(null);
		try {
			const result = await testSmtpConnection({
				host: host.trim(),
				port,
				security,
				username: username.trim(),
				...(password ? { password } : {}),
				clearPassword,
			});
			if (result.ok) {
				setTestResult({ ok: true, message: t("smtpSettings.testSuccess") });
			} else {
				setTestResult({ ok: false, message: t("smtpSettings.testFailed", { error: result.error }) });
			}
		} catch (error) {
			setTestResult({
				ok: false,
				message: t("smtpSettings.testFailed", { error: error instanceof Error ? error.message : String(error) }),
			});
		} finally {
			setTesting(false);
		}
	}

	async function handleReset() {
		if (!settings) return;
		if (!hasAnySavedOverride) {
			applyLoaded(settings);
			setTestResult(null);
			toast.success(t("smtpSettings.resetDone"));
			return;
		}
		const ok = await confirmDestructive({
			title: t("smtpSettings.resetTitle"),
			message: t("smtpSettings.resetConfirm"),
			confirmLabel: t("smtpSettings.resetAction"),
		});
		if (!ok) return;
		setResetting(true);
		setTestResult(null);
		try {
			const updated = await resetSmtpSettings();
			applyLoaded(updated);
			toast.success(t("smtpSettings.resetDone"));
		} catch (error) {
			toast.error(error instanceof Error ? error.message : t("smtpSettings.resetFailed"));
		} finally {
			setResetting(false);
		}
	}

	const busy = saving || testing || resetting;
	const hasAnySavedOverride = settings?.source === "saved" || settings?.smtpUrlSource === "saved";
	const isDirty = settings
		? host !== settings.host
			|| security !== settings.security
			|| portText !== (settings.port !== null ? String(settings.port) : "")
			|| username !== settings.username
			|| password.length > 0
			|| clearPassword
			|| smtpUrl !== settings.smtpUrl
		: false;
	const sourceVariant = settings?.source === "saved" ? "success" : settings?.source === "env" ? "secondary" : "warning";
	const sourceLabel = settings
		? t(
			settings.source === "saved"
				? "smtpSettings.sourceSaved"
				: settings.source === "env"
					? "smtpSettings.sourceEnv"
					: "smtpSettings.sourceNone",
		)
		: "";

	return (
		<div className="space-y-8">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<PageHeader
					title={t("smtpSettings.title")}
					description={t("smtpSettings.description")}
				/>
				{settings && (
					<Badge variant={sourceVariant} className="mt-1">
						{sourceLabel}
					</Badge>
				)}
			</div>

			{settings && !settings.encrypted && (
				<Alert tone="warning">{t("smtpSettings.encryptionMissing")}</Alert>
			)}

			{security === "none" && (username.trim().length > 0 || password.length > 0 || (settings?.hasPassword && !clearPassword)) && (
				<Alert tone="warning">{t("smtpSettings.plainAuthWarning")}</Alert>
			)}

			{testResult && (
				<Alert tone={testResult.ok ? "success" : "danger"} role="status">
					{testResult.message}
				</Alert>
			)}

			<form onSubmit={handleSave} className="space-y-8">
				<SectionGroup>
					<Section title={t("smtpSettings.serverSection")} description={t("smtpSettings.serverSectionHint")}>
						<div className="divide-y divide-line-subtle">
							<SettingRow
								label={t("smtpSettings.hostLabel")}
								htmlFor="smtp-host"
								description={t("smtpSettings.hostHint")}
							>
								<Input
									id="smtp-host"
									type="text"
									value={host}
									placeholder="172.18.0.1 / smtp.example.com"
									autoComplete="off"
									onChange={(event) => {
										setHost(event.target.value);
										setTestResult(null);
									}}
									disabled={!loaded || busy}
								/>
							</SettingRow>

							<SettingRow
								label={t("smtpSettings.securityLabel")}
								htmlFor="smtp-security"
								description={t("smtpSettings.securityHint")}
							>
								<Select
									id="smtp-security"
									value={security}
									containerClassName="w-full"
									className="h-9 text-sm"
									onChange={(event) => handleSecurityChange(event.target.value as SmtpSecurity)}
									disabled={!loaded || busy}
								>
									<option value="starttls">{t("smtpSettings.securityStarttls")}</option>
									<option value="tls">{t("smtpSettings.securityTls")}</option>
									<option value="none">{t("smtpSettings.securityNone")}</option>
								</Select>
							</SettingRow>

							<SettingRow
								label={t("smtpSettings.portLabel")}
								htmlFor="smtp-port"
								description={t("smtpSettings.portHint")}
							>
								<Input
									id="smtp-port"
									type="number"
									min={1}
									max={65535}
									step={1}
									value={portText}
									placeholder={String(DEFAULT_PORTS[security])}
									onChange={(event) => {
										setPortText(event.target.value);
										setTestResult(null);
									}}
									disabled={!loaded || busy}
								/>
							</SettingRow>

							<SettingRow
								label={t("smtpSettings.userLabel")}
								htmlFor="smtp-user"
								description={t("smtpSettings.userHint")}
							>
								<Input
									id="smtp-user"
									type="text"
									value={username}
									placeholder={t("smtpSettings.userPlaceholder")}
									autoComplete="off"
									onChange={(event) => {
										setUsername(event.target.value);
										setTestResult(null);
									}}
									disabled={!loaded || busy}
								/>
							</SettingRow>

							<SettingRow
								label={t("smtpSettings.passwordLabel")}
								htmlFor="smtp-password"
								description={
									clearPassword
										? t("smtpSettings.passwordWillClear")
										: settings?.hasPassword
											? t(settings.passwordSource === "saved" ? "smtpSettings.passwordSavedHint" : "smtpSettings.passwordEnvHint")
											: t("smtpSettings.passwordHint")
								}
							>
								<div className="space-y-2">
									<Input
										id="smtp-password"
										type="password"
										value={password}
										placeholder={settings?.hasPassword && !clearPassword ? "••••••••••••" : t("smtpSettings.passwordPlaceholder")}
										autoComplete="new-password"
										onChange={(event) => {
											setPassword(event.target.value);
											if (event.target.value) setClearPassword(false);
											setTestResult(null);
										}}
										disabled={!loaded || busy}
									/>
									{settings?.hasPassword && settings.passwordSource === "saved" && (
										<Button
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => {
												setPassword("");
												setClearPassword((prev) => !prev);
												setTestResult(null);
											}}
											disabled={busy}
										>
											{clearPassword ? t("smtpSettings.keepPassword") : t("smtpSettings.clearPassword")}
										</Button>
									)}
								</div>
							</SettingRow>
						</div>
					</Section>

					<Section title={t("smtpSettings.mailerSection")} description={t("smtpSettings.mailerSectionHint")}>
						<div className="divide-y divide-line-subtle">
							<SettingRow
								label={t("smtpSettings.smtpUrlLabel")}
								htmlFor="smtp-url"
								description={t("smtpSettings.smtpUrlHint")}
							>
								<Input
									id="smtp-url"
									type="text"
									value={smtpUrl}
									placeholder="smtp://172.18.0.1:2525"
									autoComplete="off"
									onChange={(event) => setSmtpUrl(event.target.value)}
									disabled={!loaded || busy}
								/>
							</SettingRow>
						</div>
					</Section>
				</SectionGroup>

				<div className="flex flex-wrap items-center gap-3">
					<Button type="submit" disabled={!loaded || busy}>
						{saving ? t("smtpSettings.saving") : t("smtpSettings.save")}
					</Button>
					<Button type="button" variant="outline" onClick={() => void handleTest()} disabled={!loaded || busy}>
						{testing ? t("smtpSettings.testing") : t("smtpSettings.test")}
					</Button>
					<Button
						type="button"
						variant="outline"
						onClick={() => void handleReset()}
						disabled={!loaded || busy || (!hasAnySavedOverride && !isDirty)}
					>
						{resetting ? t("smtpSettings.resetting") : t("smtpSettings.reset")}
					</Button>
				</div>
			</form>

			{settings && (settings.envDefaults.host || settings.envDefaults.smtpUrl) && (
				<div className="rounded-xl border border-line-subtle bg-white px-4 py-3 text-sm text-fg-muted">
					<p className="font-medium text-fg">{t("smtpSettings.envInfoTitle")}</p>
					<p className="mt-1 font-mono text-xs">
						{settings.envDefaults.host
							? `SMTP_HOST=${settings.envDefaults.host} · SMTP_PORT=${settings.envDefaults.port ?? DEFAULT_PORTS[settings.envDefaults.security]} · SMTP_SECURITY=${settings.envDefaults.security}`
							: null}
						{settings.envDefaults.host && settings.envDefaults.smtpUrl ? " · " : null}
						{settings.envDefaults.smtpUrl ? `SMTP_URL=${settings.envDefaults.smtpUrl}` : null}
					</p>
				</div>
			)}
		</div>
	);
}
