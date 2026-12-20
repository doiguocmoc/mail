"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useLanguage } from "@/components/language-provider";
import { MailboxSettingsView } from "@/app/(admin)/mailboxes/[id]/MailboxSettingsView";
import type { ManagedAccount } from "../types";
import { fetchManagedAccount } from "../utils";

export default function AccountMailboxesPage() {
	const { t } = useLanguage();
	const { id } = useParams<{ id: string }>();
	const [account, setAccount] = useState<ManagedAccount | null>(null);
	const [message, setMessage] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		setAccount(null);
		setMessage(null);
		void fetchManagedAccount(id)
			.then((loaded) => {
				if (!cancelled) setAccount(loaded);
			})
			.catch((error) => {
				if (!cancelled) setMessage(error instanceof Error ? error.message : t("account.loadFailed"));
			});
		return () => {
			cancelled = true;
		};
	}, [id, t]);

	if (!account) {
		return <p className="text-sm text-neutral-500">{message ?? t("account.loadingAccount")}</p>;
	}

	if (!account.mailboxId) {
		return (
			<div className="space-y-6">
				<div>
					<h1 className="text-2xl md:text-3xl font-medium text-neutral-900">{t("accountSettings.mailboxes")}</h1>
					<p className="mt-2 text-sm text-neutral-500">{account.email}</p>
				</div>
				<p className="rounded-3xl bg-white p-6 text-sm text-neutral-500">{t("mailboxes.none")}</p>
			</div>
		);
	}

	return (
		<MailboxSettingsView
			mailboxId={account.mailboxId}
			afterDeleteHref={`/accounts/${id}`}
			titleKey="accountSettings.mailboxes"
		/>
	);
}
