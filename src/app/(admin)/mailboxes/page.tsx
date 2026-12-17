"use client";

import { cn } from "@/lib/utils";
import { useSettingsHeaderClass } from "@/components/settings/settings-heading";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLanguage } from "@/components/language-provider";
import { useSettingsModal } from "@/components/settings/settings-modal-context";
import { List, ListRow } from "@/components/ui/list";
import { SectionRowSkeleton } from "@/components/page-skeletons";
import { ProgressiveAvatarImage } from "@/components/progressive-avatar-image";
import { authFetch } from "@/lib/auth/client";
import type { Domain, MailboxesResponse } from "./types";
import { formatAccountDateTime } from "../accounts/utils";
import { getMailboxAddress, getMailboxesBase, getMailboxName } from "./utils";

const COLUMNS = "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 md:grid-cols-[auto_minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]";
const STATUS_STYLES = {
	active: "bg-green-600/10 text-green-800",
	disabled: "bg-neutral-100 text-neutral-600",
	pendingDeletion: "bg-red-100 text-red-700",
};

export default function MailboxesPage() {
	const headerClass = useSettingsHeaderClass();
	const { t } = useLanguage();
	const settingsModal = useSettingsModal();
	const routeBase = getMailboxesBase(usePathname());
	const base = settingsModal?.mailboxesBase ?? routeBase;

	const domains = useQuery({
		queryKey: ["domains"],
		queryFn: async () => {
			const res = await authFetch("/api/domains");
			return (await res.json()) as { domains: Domain[] };
		},
	});

	const mailboxes = useQuery({
		queryKey: ["mailboxes"],
		queryFn: async () => {
			const res = await authFetch("/api/mailboxes");
			return (await res.json()) as MailboxesResponse;
		},
	});

	const domainMap = new Map(
		(domains.data?.domains ?? []).map((d) => [d.id, d.hostname]),
	);

	return (
		<div className="space-y-6">
			<div className={cn("flex items-center justify-end gap-4", headerClass)}>
				<h1 className={settingsModal ? "mr-auto text-xl font-semibold text-fg" : "mr-auto text-2xl md:text-3xl font-medium"}>{t("mailboxes.title")}</h1>
			</div>
			<section className="space-y-3">
				{/* <div className="flex items-center justify-between">
					<span className="text-sm text-neutral-500">
						{(mailboxes.data?.mailboxes ?? []).length} total
					</span>
				</div> */}
				{mailboxes.isLoading && (
					<SectionRowSkeleton />
				)}
				{!mailboxes.isLoading && (mailboxes.data?.mailboxes ?? []).length === 0 && (
					<p className={cn("text-sm text-neutral-500", !settingsModal && "rounded-2xl bg-white px-5 py-4")}>
						{t("mailboxes.none")}
					</p>
				)}
				<List className={cn(settingsModal && "gap-0 divide-y divide-line-subtle [&>*]:rounded-none! [&>*]:px-0")}>
					<div className={`${COLUMNS} bg-white px-5 py-3 text-xs font-medium uppercase text-neutral-500`}>
						<span className="w-10" />
						<span>{t("common.name")}</span>
						<span className="hidden md:block">{t("accounts.colStatus")}</span>
						<span className="hidden md:block">{t("accounts.colLastSignIn")}</span>
					</div>
					{(mailboxes.data?.mailboxes ?? []).map((mailbox) => {
						const mailboxWithHostname = {
							...mailbox,
							hostname: mailbox.hostname ?? domainMap.get(mailbox.domainId) ?? "?",
						};

						return (
							<ListRow key={mailbox.id} asChild className={`${COLUMNS} px-5 py-4`}>
								<Link
									href={`${base}/${mailbox.id}`}
									className="group transition-colors hover:bg-blue-50/40"
								>
									<span className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-blue-100 text-sm font-semibold text-blue-700">
										{getMailboxName(mailboxWithHostname).trim().charAt(0).toUpperCase() || "?"}
										{mailbox.hasAvatar && (
											<ProgressiveAvatarImage
												src={`/api/mailboxes/${mailbox.id}/avatar`}
												alt={t("mailboxes.profileAlt", { name: getMailboxName(mailboxWithHostname) })}
												className="absolute inset-0 h-full w-full object-cover"
											/>
										)}
									</span>
									<span className="min-w-0">
										<span className="flex min-w-0 items-center gap-2">
											<span className="block truncate text-sm font-semibold text-neutral-900">
												{getMailboxName(mailboxWithHostname)}
											</span>
										</span>
										<span className="block truncate no-font-mono text-sm text-neutral-500">
											{getMailboxAddress(mailboxWithHostname)}
										</span>
									</span>
									<span className="hidden md:block">
										<span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[mailbox.status ?? "active"]}`}>
											{t(`accounts.status.${mailbox.status ?? "active"}`, { date: "" })}
										</span>
									</span>
									<span className="hidden text-sm text-neutral-500 md:block">
										{mailbox.lastSignInAt ? formatAccountDateTime(mailbox.lastSignInAt) : t("accounts.neverSignedIn")}
									</span>
								</Link>
							</ListRow>
						);
					})}
				</List>
			</section>
		</div>
	);
}
