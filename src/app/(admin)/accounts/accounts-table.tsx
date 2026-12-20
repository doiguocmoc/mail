"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, MoreVertical, RotateCcw, Trash2 } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { ProgressiveAvatarImage } from "@/components/progressive-avatar-image";
import {
	Checkbox,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
	EmptyState,
	IconButton,
	Panel,
	Skeleton,
	Tooltip,
} from "@/design-system";
import { getAvatarColorStyle } from "@/lib/avatar-colors";
import { getAccountPurgeDate, getAccountStatus } from "@/lib/accounts/deletion-utils";
import { normalizeStoragePlan, STORAGE_PLAN_GB } from "@/lib/plans";
import { cn } from "@/lib/utils";
import { formatAccountDate, formatAccountDateTime } from "./utils";
import type { AccountsTableProps } from "./accounts-table-types";

const STATUS_BADGE_STYLES = {
	active: "border-success-line bg-success-tint text-success",
	disabled: "border-line-subtle bg-surface-muted text-fg-secondary",
	pendingDeletion: "border-danger-line bg-danger-tint text-danger-strong",
} as const;

const STATUS_DOT_STYLES = {
	active: "bg-success-accent",
	disabled: "bg-fg-subtle",
	pendingDeletion: "bg-danger",
} as const;

const PLAN_BADGE_STYLES = {
	max: "border-accent-selected bg-accent-selected text-accent-strong",
	pro: "border-accent-selected bg-accent-surface text-accent-strong",
	standard: "border-line-subtle bg-surface-muted text-fg-secondary",
} as const;

const BADGE_BASE = "inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium leading-4";

export function AccountsTable({ accounts, planLimitsGb, currentUserId, isPrimaryAdmin, loading, selected, onSelectedChange, onDeleteSelected, onRestore, restoringId }: AccountsTableProps) {
	const { t } = useLanguage();
	const router = useRouter();
	const isSelectable = (account: AccountsTableProps["accounts"][number]) =>
		!account.isPrimaryAdmin && account.id !== currentUserId && !account.deletedAt && (isPrimaryAdmin || account.role !== "admin");
	const selectable = accounts.filter(isSelectable);
	const allSelected = selectable.length > 0 && selectable.every((account) => selected.has(account.id));

	function toggle(id: string, checked: boolean) {
		const next = new Set(selected);
		if (checked) next.add(id);
		else next.delete(id);
		onSelectedChange(next);
	}

	function handleRowClick(event: React.MouseEvent<HTMLTableRowElement>, href: string) {
		const target = event.target as HTMLElement;
		if (target.closest("a, button, input, label, [role='menuitem']")) return;
		router.push(href);
	}

	return (
		<Panel padding="none" className="overflow-hidden border border-line-subtle shadow-sm">
			<div className="overflow-x-auto">
				<table className="w-full border-collapse text-left">
					<thead className="border-b border-line-subtle bg-surface-subtle text-xs font-medium uppercase tracking-wide text-fg-muted">
						<tr>
							<th scope="col" className="w-12 py-3 pl-5 pr-2 align-middle">
								<div className="flex items-center justify-center">
									<Checkbox
										aria-label={t("accounts.selectAll")}
										checked={allSelected}
										disabled={!selectable.length}
										onChange={(event) => onSelectedChange(event.target.checked ? new Set(selectable.map((account) => account.id)) : new Set())}
									/>
								</div>
							</th>
							<th scope="col" className="min-w-60 px-3 py-3 align-middle">
								{selected.size ? t("common.selectedCount", { count: selected.size }) : t("accounts.colAccount")}
							</th>
							<th scope="col" className="hidden whitespace-nowrap px-4 py-3 align-middle md:table-cell">
								{t("accounts.colStatus")}
							</th>
							<th scope="col" className="hidden whitespace-nowrap px-4 py-3 align-middle md:table-cell">
								{t("accounts.colLastSignIn")}
							</th>
							<th scope="col" className="w-12 py-3 pl-2 pr-4 text-right align-middle">
								<div className="flex justify-end">
									<DropdownMenu>
										<DropdownMenuTrigger asChild>
											<IconButton className="h-7 w-7 text-fg-muted hover:text-fg" aria-label={t("accounts.moreActions")}>
												<MoreVertical className="h-4 w-4" />
											</IconButton>
										</DropdownMenuTrigger>
										<DropdownMenuContent align="end" sideOffset={6} className="min-w-48 normal-case tracking-normal">
											<DropdownMenuItem
												destructive
												icon={<Trash2 className="h-4 w-4" />}
												disabled={!selected.size}
												onSelect={onDeleteSelected}
											>
												{t("accounts.deleteSelected")}
											</DropdownMenuItem>
										</DropdownMenuContent>
									</DropdownMenu>
								</div>
							</th>
						</tr>
					</thead>
					<tbody className="divide-y divide-line-subtle">
						{loading &&
							Array.from({ length: 3 }, (_, index) => (
								<tr key={index}>
									<td className="py-4 pl-5 pr-2 align-middle">
										<Skeleton className="mx-auto h-4 w-4 rounded" />
									</td>
									<td className="px-3 py-4 align-middle">
										<div className="flex items-center gap-3.5">
											<Skeleton className="h-10 w-10 shrink-0 rounded-full" />
											<div className="min-w-0 flex-1 space-y-2">
												<Skeleton className="h-4 w-36" />
												<Skeleton className="h-3.5 w-48" />
											</div>
										</div>
									</td>
									<td className="hidden px-4 py-4 align-middle md:table-cell">
										<Skeleton className="h-5 w-28 rounded-full" />
									</td>
									<td className="hidden px-4 py-4 align-middle md:table-cell">
										<Skeleton className="h-4 w-32" />
									</td>
									<td className="py-4 pl-2 pr-4 align-middle" />
								</tr>
							))}
						{!loading && accounts.length === 0 && (
							<tr>
								<EmptyState asChild>
									<td colSpan={5} className="px-5 py-8 text-center text-sm text-fg-muted">
										{t("accounts.empty")}
									</td>
								</EmptyState>
							</tr>
						)}
						{!loading &&
							accounts.map((account) => {
								const locked = !isPrimaryAdmin && account.role === "admin" && account.id !== currentUserId;
								const isDeleted = !!account.deletedAt;
								const isInteractive = !isDeleted && !locked;
								const href = `/accounts/${account.id}`;
								const status = getAccountStatus({ disabled: !!account.disabled, deletedAt: account.deletedAt });
								const statusLabel = status === "pendingDeletion" && account.deletedAt
									? t("accounts.status.pendingDeletion", { date: formatAccountDate(getAccountPurgeDate(new Date(account.deletedAt)).toISOString()) })
									: t(`accounts.status.${status}`);
								const plan = normalizeStoragePlan(account.storagePlan);
								const gb = account.storageLimitGb ?? (planLimitsGb ?? STORAGE_PLAN_GB)[plan];
								const roleLabel = account.isPrimaryAdmin
									? t("accounts.primaryAdmin")
									: t(account.role === "admin" ? "accounts.roleAdmin" : "accounts.roleUser");
								const roleBadgeClass = account.isPrimaryAdmin
									? "border-warning-line bg-warning-tint text-warning"
									: account.role === "admin"
										? "border-accent-selected bg-accent-tint text-accent-strong"
										: "border-line-subtle bg-surface-muted text-fg-secondary";
								const planLabel = account.storageLimitGb
									? t("plans.customBadge", { gb })
									: t("plans.badge", { name: t(`plans.${plan}`), gb });
								const statusBadge = (
									<span className={cn(BADGE_BASE, "gap-1.5 px-2.5", STATUS_BADGE_STYLES[status])}>
										<span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", STATUS_DOT_STYLES[status])} aria-hidden="true" />
										{statusLabel}
									</span>
								);
								const identity = (
									<div className="flex min-w-0 items-center gap-3.5">
										<span
											style={getAvatarColorStyle(account.email)}
											className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full text-sm font-semibold"
										>
											{account.name.charAt(0).toUpperCase()}
											{account.hasAvatar && (
												<ProgressiveAvatarImage
													src={`/api/accounts/${account.id}/avatar`}
													alt=""
													className="absolute inset-0 h-full w-full object-cover"
												/>
											)}
										</span>
										<div className="min-w-0 flex-1">
											<span className="block truncate text-sm font-semibold leading-5 text-fg">
												{account.name}
											</span>
											<span className="block truncate text-sm leading-5 text-fg-muted">
												{account.email}
											</span>
											<div className="mt-1.5 flex flex-wrap items-center gap-1.5">
												<span className={cn(BADGE_BASE, roleBadgeClass)}>{roleLabel}</span>
												<span className={cn(BADGE_BASE, "tabular-nums", PLAN_BADGE_STYLES[plan])}>{planLabel}</span>
												<span className="md:hidden">{statusBadge}</span>
											</div>
										</div>
									</div>
								);

								return (
									<tr
										key={account.id}
										aria-disabled={locked || undefined}
										title={locked ? t("accounts.lockedAdmin") : undefined}
										onClick={isInteractive ? (event) => handleRowClick(event, href) : undefined}
										className={cn(
											"group transition-colors",
											isDeleted && "opacity-75",
											locked && "cursor-not-allowed opacity-50",
											isInteractive && "cursor-pointer hover:bg-surface-subtle",
										)}
									>
										<td
											className="py-3.5 pl-5 pr-2 align-middle"
											onClick={(event) => event.stopPropagation()}
										>
											<div className="flex items-center justify-center">
												<Checkbox
													aria-label={t("accounts.selectOne", { name: account.name })}
													checked={selected.has(account.id)}
													disabled={!isSelectable(account)}
													onChange={(event) => toggle(account.id, event.target.checked)}
												/>
											</div>
										</td>
										<td className="px-3 py-3.5 align-middle">
											{isInteractive ? (
												<Link
													href={href}
													className="block min-w-0 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
												>
													{identity}
												</Link>
											) : (
												identity
											)}
										</td>
										<td className="hidden whitespace-nowrap px-4 py-3.5 align-middle md:table-cell">
											{statusBadge}
										</td>
										<td className="hidden whitespace-nowrap px-4 py-3.5 align-middle text-sm tabular-nums text-fg-muted md:table-cell">
											{account.lastSignInAt ? formatAccountDateTime(account.lastSignInAt) : t("accounts.neverSignedIn")}
										</td>
										<td
											className="py-3.5 pl-2 pr-4 text-right align-middle"
											onClick={isDeleted ? (event) => event.stopPropagation() : undefined}
										>
											{isDeleted ? (
												<div className="flex justify-end">
													<Tooltip label={t("accounts.restore")}>
														<IconButton
															className="h-7 w-7 text-fg-muted hover:text-fg"
															aria-label={t("accounts.restoreAccount", { name: account.name })}
															disabled={locked || restoringId === account.id}
															onClick={() => onRestore(account)}
														>
															<RotateCcw className="h-4 w-4" />
														</IconButton>
													</Tooltip>
												</div>
											) : isInteractive ? (
												<span className="inline-flex h-7 w-7 items-center justify-center text-fg-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-fg-muted" aria-hidden="true">
													<ChevronRight className="h-4 w-4" />
												</span>
											) : null}
										</td>
									</tr>
								);
							})}
					</tbody>
				</table>
			</div>
		</Panel>
	);
}
