"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import { EditableRow, Skeleton } from "@/design-system";
import { useSecurityStatus } from "./security-status-store";
import { StepUpDialog } from "./step-up-dialog";
import { loadAccountSettings, updateForwardingEmail } from "./utils";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function ForwardingEmailSettings() {
	const { t } = useLanguage();
	const { status: securityStatus } = useSecurityStatus();
	const [forwardingEmail, setForwardingEmail] = useState("");
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [status, setStatus] = useState<string | null>(null);
	// The new address waits here until the password confirmation completes.
	const [pendingEmail, setPendingEmail] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;

		loadAccountSettings()
			.then((user) => {
				if (cancelled) return;
				setForwardingEmail(user.forwardingEmail ?? "");
				setLoading(false);
			})
			.catch((error) => {
				if (cancelled) return;
				setLoadError(
					error instanceof Error
						? error.message
						: t("settings.forwarding.loadFailed"),
				);
				setLoading(false);
			});

		return () => {
			cancelled = true;
		};
	}, [t]);

	async function saveForwarding(stepUpToken: string) {
		if (pendingEmail === null) return;
		setStatus(null);
		try {
			const saved = await updateForwardingEmail(pendingEmail, stepUpToken);
			setForwardingEmail(saved);
			setStatus(saved ? t("common.saved") : t("settings.forwarding.disabled"));
		} catch (error) {
			setStatus(
				error instanceof Error
					? error.message
					: t("settings.forwarding.updateFailed"),
			);
		}
	}

	if (loadError) {
		return (
			<p role="alert" className="text-sm text-danger">
				{loadError}
			</p>
		);
	}

	if (loading) {
		return <Skeleton className="h-14 w-full" />;
	}

	return (
		<>
			<EditableRow
				id="forwardingEmail"
				type="email"
				autoComplete="email"
				label={t("settings.forwarding.label")}
				description={
					<>
						{t("settings.forwarding.description")}
						{status && (
							<span role="status" className="block">
								{status}
							</span>
						)}
					</>
				}
				info={t("settings.forwarding.descriptionInfo")}
				value={forwardingEmail}
				placeholder={t("settings.forwarding.placeholder")}
				onSave={(next) => {
					const trimmed = next.trim();
					if (trimmed && !EMAIL_PATTERN.test(trimmed)) {
						throw new Error(t("settings.forwarding.invalid"));
					}
					setStatus(null);
					if (trimmed === forwardingEmail) return;
					setPendingEmail(trimmed);
				}}
			/>
			<StepUpDialog
				open={pendingEmail !== null}
				hasPassword={securityStatus?.passwordSet ?? true}
				hasPasskey={(securityStatus?.passkeys.length ?? 0) > 0}
				requireSecondFactor={securityStatus?.requireSecondFactor ?? false}
				totpEnabled={securityStatus?.totpEnabled ?? false}
				action="profile.recovery_email"
				onOpenChange={(open) => {
					if (!open) setPendingEmail(null);
				}}
				onAuthorized={saveForwarding}
			/>
		</>
	);
}
