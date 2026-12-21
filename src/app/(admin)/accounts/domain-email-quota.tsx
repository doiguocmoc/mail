"use client";

import Link from "next/link";
import { Globe2 } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Badge, Panel } from "@/design-system";
import { getDomainEmailQuota } from "@/lib/domains/email-limit";
import { cn } from "@/lib/utils";
import type { Domain } from "./types";

type DomainEmailQuotaProps = {
	domains: Domain[];
	canManageDomains: boolean;
};

export function DomainEmailQuota({ domains, canManageDomains }: DomainEmailQuotaProps) {
	const { t } = useLanguage();
	if (domains.length === 0) return null;

	return (
		<Panel padding="md" className="border border-line-subtle shadow-sm">
			<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
				<h2 className="text-sm font-semibold text-fg">{t("accounts.emailQuota.title")}</h2>
				{canManageDomains && (
					<Link href="/domains" className="text-xs font-medium text-accent hover:text-accent-strong">
						{t("accounts.emailQuota.manageLimit")}
					</Link>
				)}
			</div>
			<div className={cn("grid gap-3", domains.length > 1 && "sm:grid-cols-2 lg:grid-cols-3")}>
				{domains.map((domain) => {
					const quota = getDomainEmailQuota(domain.mailboxCount ?? 0, domain.maxMailboxes);
					const isNearLimit = quota.percent !== null && quota.percent >= 80 && !quota.atLimit;
					const barClass = quota.atLimit ? "bg-danger" : isNearLimit ? "bg-warning" : "bg-primary";
					const badgeVariant = quota.atLimit ? "warning" : quota.limit === null ? "secondary" : "success";

					return (
						<div key={domain.id} className="rounded-xl border border-line-subtle bg-surface-subtle px-4 py-3">
							<div className="flex items-center justify-between gap-2">
								<div className="flex min-w-0 items-center gap-2">
									<Globe2 className="h-4 w-4 shrink-0 text-fg-muted" />
									<span className="truncate text-sm font-medium text-fg">{domain.hostname}</span>
								</div>
								<Badge variant={badgeVariant} className="shrink-0 text-xs normal-case tabular-nums">
									{quota.limit !== null
										? t("domains.maxEmails.badgeLimited", { used: quota.used, max: quota.limit })
										: t("domains.maxEmails.badgeUnlimited", { used: quota.used })}
								</Badge>
							</div>
							{quota.limit !== null && quota.percent !== null && (
								<div
									role="progressbar"
									aria-label={t("accounts.emailQuota.title")}
									aria-valuemin={0}
									aria-valuemax={100}
									aria-valuenow={quota.percent}
									className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-surface-muted"
								>
									<div
										className={cn("h-full rounded-full transition-[width] motion-reduce:transition-none", barClass)}
										style={{ width: `${quota.percent}%` }}
									/>
								</div>
							)}
							<p className={cn("mt-2 text-xs", quota.atLimit ? "font-medium text-danger-strong" : "text-fg-muted")}>
								{quota.limit !== null
									? quota.remaining && quota.remaining > 0
										? t("accounts.emailQuota.remaining", { count: quota.remaining })
										: t("accounts.emailQuota.limitReached")
									: t("accounts.emailQuota.unlimited")}
							</p>
						</div>
					);
				})}
			</div>
		</Panel>
	);
}
