import Link from "next/link";
import { notFound } from "next/navigation";
import { Button, Input, Label } from "@/design-system";
import { getBackupRecoverySecret } from "@/lib/backups/recovery";
import { getEnv } from "@/lib/env";
import { getServerTranslator } from "@/lib/i18n/server";
import type { BackupRecoveryPageProps } from "./types";

export const dynamic = "force-dynamic";

export default async function BackupRecoveryPage({ searchParams }: BackupRecoveryPageProps) {
	if (!getBackupRecoverySecret(getEnv())) notFound();
	const [{ result }, t] = await Promise.all([searchParams, getServerTranslator()]);

	return (
		<main className="mx-auto max-w-md space-y-4 px-6 py-12">
			<h1 className="text-xl font-semibold text-fg">{t("backupRecovery.title")}</h1>
			{result === "recovered" ? (
				<>
					<p role="status" className="text-fg">{t("backupRecovery.completed")}</p>
					<Button asChild><Link href="/">{t("backupRecovery.returnToSignIn")}</Link></Button>
				</>
			) : (
				<>
					<p className="text-fg-muted">{t("backupRecovery.description")}</p>
					{result === "unavailable" && <p role="alert" className="text-fg">{t("backupRecovery.unavailable")}</p>}
					{result === "failed" && <p role="alert" className="text-fg">{t("backupRecovery.failed")}</p>}
					<form action="/api/backups/recover" method="post" className="space-y-4">
						<div className="space-y-2">
							<Label htmlFor="backup-recovery-secret">{t("backupRecovery.secretLabel")}</Label>
							<Input id="backup-recovery-secret" name="secret" type="password" autoComplete="off" minLength={32} maxLength={256} required />
						</div>
						<Button type="submit">{t("backupRecovery.submit")}</Button>
					</form>
				</>
			)}
		</main>
	);
}
