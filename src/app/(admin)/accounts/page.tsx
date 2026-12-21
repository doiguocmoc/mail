"use client";

import { mobilePrimaryActionClass } from "@/components/page-header-utils";
import { useEffect, useState } from "react";
import { Plus } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { authFetch } from "@/lib/auth/client";
import { useCurrentUser } from "@/hooks/use-current-user";
import { defaultTranslator } from "@/lib/i18n/utils";
import { getDomainEmailQuota } from "@/lib/domains/email-limit";
import { allowedPlansForDomain, normalizeStoragePlan, planExceedsLimit, STORAGE_PLANS, STORAGE_PLAN_GB, type PlanLimitsGb, type StoragePlan } from "@/lib/plans";
import { AccountsTable } from "./accounts-table";
import { DeleteAccountsDialog } from "./delete-accounts-dialog";
import { DomainEmailQuota } from "./domain-email-quota";
import type { Account, AccountResponse, Domain } from "./types";

async function fetchAccounts(): Promise<AccountResponse> {
	const response = await authFetch("/api/accounts");
	const data = (await response.json()) as AccountResponse;
	if (!response.ok) throw new Error(data.error ?? defaultTranslator("accounts.loadFailed"));
	return data;
}

export default function AccountsPage() {
	const { t } = useLanguage();
	const currentUser = useCurrentUser();
	const canManage = !!currentUser && (currentUser.isPrimaryAdmin || currentUser.canManageUsers);
	const canChooseRole = !!currentUser?.isPrimaryAdmin;
	const [accounts, setAccounts] = useState<Account[]>([]);
	const [planLimitsGb, setPlanLimitsGb] = useState<PlanLimitsGb>(STORAGE_PLAN_GB);
	const [domains, setDomains] = useState<Domain[]>([]);
	const [username, setUsername] = useState("");
	const [domainId, setDomainId] = useState("");
	const [role, setRole] = useState<"admin" | "user">("user");
	const [storagePlan, setStoragePlan] = useState<StoragePlan>("standard");
	const [customLimitText, setCustomLimitText] = useState("");
	const [password, setPassword] = useState("");
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [createOpen, setCreateOpen] = useState(false);
	const [message, setMessage] = useState<string | null>(null);
	const [selected, setSelected] = useState<Set<string>>(new Set());
	const [deleteOpen, setDeleteOpen] = useState(false);
	const [restoringId, setRestoringId] = useState<string | null>(null);

	async function loadAccounts() {
		const data = await fetchAccounts();
		setAccounts(data.accounts ?? []);
		if (data.planLimitsGb) setPlanLimitsGb(data.planLimitsGb);
	}

	async function loadDomains() {
		const response = await authFetch("/api/domains");
		const data = (await response.json()) as { domains?: Domain[]; error?: string };
		if (!response.ok) throw new Error(data.error ?? t("accounts.domainsFailed"));
		const list = data.domains ?? [];
		setDomains(list);
		setDomainId((current) => (current && list.some((domain) => domain.id === current) ? current : list[0]?.id ?? ""));
	}

	async function refreshAccountsAndDomains() {
		await Promise.all([loadAccounts(), loadDomains()]);
	}

	useEffect(() => {
		fetchAccounts().then(async (list) => {
			setAccounts(list.accounts ?? []);
			if (list.planLimitsGb) setPlanLimitsGb(list.planLimitsGb);
			await loadDomains();
		}).catch((error) => {
			const text = error instanceof Error ? error.message : t("accounts.loadFailed");
			setMessage(text);
		}).finally(() => setLoading(false));
	}, []);

	const selectedDomain = domains.find((domain) => domain.id === domainId);
	const selectedDomainPlan = normalizeStoragePlan(selectedDomain?.storagePlan);
	const allowedPlans = allowedPlansForDomain(selectedDomainPlan, !!currentUser?.isPrimaryAdmin);
	const selectedDomainQuota = selectedDomain
		? getDomainEmailQuota(selectedDomain.mailboxCount ?? 0, selectedDomain.maxMailboxes)
		: null;
	const selectedDomainAtLimit = !!selectedDomainQuota?.atLimit;

	function handleDomainChange(nextDomainId: string) {
		setDomainId(nextDomainId);
		const nextDomain = domains.find((domain) => domain.id === nextDomainId);
		const nextDomainPlan = normalizeStoragePlan(nextDomain?.storagePlan);
		if (!currentUser?.isPrimaryAdmin && planExceedsLimit(storagePlan, nextDomainPlan)) {
			setStoragePlan(nextDomainPlan);
		}
	}

	async function createAccount(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setSaving(true);
		setMessage(null);
		try {
			const trimmedLimit = customLimitText.trim();
			const storageLimitGb = trimmedLimit ? Number(trimmedLimit) : null;
			const response = await authFetch("/api/accounts", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ username, domainId, password, role, storagePlan, storageLimitGb, useAllDomains: false, aliases: [] }),
			});
			const data = (await response.json()) as AccountResponse;
			if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : t("accounts.checkDetails"));
			setUsername("");
			setPassword("");
			setStoragePlan("standard");
			setCustomLimitText("");
			setCreateOpen(false);
			await refreshAccountsAndDomains();
		} catch (error) {
			setMessage(error instanceof Error ? error.message : t("accounts.createFailed"));
		} finally {
			setSaving(false);
		}
	}

	async function restoreAccount(account: Account) {
		setRestoringId(account.id);
		setMessage(null);
		try {
			const response = await authFetch(`/api/accounts/${account.id}/restore`, { method: "POST" });
			const data = (await response.json()) as { error?: string };
			if (!response.ok) throw new Error(data.error ?? t("accounts.restoreFailed"));
			await refreshAccountsAndDomains();
		} catch (error) {
			setMessage(error instanceof Error ? error.message : t("accounts.restoreFailed"));
		} finally {
			setRestoringId(null);
		}
	}

	return <div className="space-y-6">
		<div className="flex items-center justify-between gap-4"><div><h1 className="text-2xl md:text-3xl font-medium text-neutral-900">{t("accounts.title")}</h1><p className="mt-2 text-sm text-neutral-500">{t("accounts.description")}</p></div>{canManage && <Button className={mobilePrimaryActionClass} onClick={() => { setMessage(null); setCreateOpen(true); }}><Plus className="h-4 w-4" />{t("accounts.new")}</Button>}</div>
		{message && !createOpen && <p role="alert" className="text-sm text-danger-strong">{message}</p>}
		{!loading && domains.length > 0 && (
			<DomainEmailQuota
				domains={domains}
				canManageDomains={!!currentUser && (currentUser.isPrimaryAdmin || currentUser.canManageDomains)}
			/>
		)}
		<div className="relative">
			<AccountsTable accounts={accounts} planLimitsGb={planLimitsGb} currentUserId={currentUser?.id} isPrimaryAdmin={!!currentUser?.isPrimaryAdmin} loading={loading} selected={selected} onSelectedChange={setSelected} onDeleteSelected={() => setDeleteOpen(true)} onRestore={restoreAccount} restoringId={restoringId} />
		</div>
		<DeleteAccountsDialog open={deleteOpen} onOpenChange={setDeleteOpen} accounts={accounts.filter((account) => selected.has(account.id))} candidates={accounts} onDeleted={async () => { setDeleteOpen(false); setSelected(new Set()); await refreshAccountsAndDomains(); }} />
		<Dialog open={createOpen} onOpenChange={setCreateOpen}><DialogContent className="max-h-[calc(100dvh-4rem)] w-[min(640px,calc(100vw-32px))] overflow-y-auto"><DialogHeader><DialogTitle>{t("accounts.addTitle")}</DialogTitle><DialogDescription>{t("accounts.addDescription")}</DialogDescription></DialogHeader><form onSubmit={createAccount} autoComplete="off"><fieldset disabled={saving} className="space-y-4">
			<div className="space-y-2">
				<Label htmlFor="account-username">{t("auth.email")}</Label>
				<div className="flex h-10 overflow-hidden rounded-md border border-line bg-surface">
					<Input id="account-username" autoComplete="off" value={username} onChange={(event) => setUsername(event.target.value)} placeholder={t("accounts.username")} className="min-w-0 flex-1 rounded-none border-0 shadow-none" required />
					<span className="flex items-center text-sm text-fg-muted">@</span>
					<Select aria-label={t("accounts.domain")} value={domainId} onChange={(event) => handleDomainChange(event.target.value)} containerClassName="min-w-0 max-w-[55%] shrink-0 rounded-none border-0 px-0" className="bg-transparent px-3 text-sm" required>
						<option value="">{t("accounts.selectDomain")}</option>
						{domains.map((domain) => {
							const quota = getDomainEmailQuota(domain.mailboxCount ?? 0, domain.maxMailboxes);
							const label = quota.limit !== null ? `${domain.hostname} (${quota.used}/${quota.limit})` : domain.hostname;
							return <option key={domain.id} value={domain.id}>{label}</option>;
						})}
					</Select>
				</div>
				{selectedDomainQuota && (
					<p className={`text-xs leading-5 ${selectedDomainAtLimit ? "font-medium text-danger-strong" : "text-fg-muted"}`}>
						{selectedDomainQuota.limit !== null
							? selectedDomainQuota.remaining && selectedDomainQuota.remaining > 0
								? t("accounts.emailQuota.dialogRemaining", { used: selectedDomainQuota.used, max: selectedDomainQuota.limit, remaining: selectedDomainQuota.remaining })
								: t("accounts.emailQuota.dialogLimitReached", { used: selectedDomainQuota.used, max: selectedDomainQuota.limit })
							: t("accounts.emailQuota.dialogUnlimited", { used: selectedDomainQuota.used })}
					</p>
				)}
			</div>
			<div className="space-y-2"><Label htmlFor="account-password">{t("auth.password")}</Label><Input id="account-password" type="password" autoComplete="new-password" minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} required /></div>
			<div className="space-y-2">
				<Label htmlFor="account-plan">{t("plans.label")}</Label>
				<Select id="account-plan" value={storagePlan} onChange={(event) => setStoragePlan(event.target.value as StoragePlan)} containerClassName="h-10 w-full bg-white px-0" className="px-3 text-sm">
					{STORAGE_PLANS.map((plan) => (
						<option key={plan} value={plan} disabled={!allowedPlans.includes(plan)}>
							{t("plans.option", { name: t(`plans.${plan}`), gb: planLimitsGb[plan] })}
						</option>
					))}
				</Select>
				{!currentUser?.isPrimaryAdmin && selectedDomainPlan !== "max" && (
					<p className="text-xs leading-5 text-neutral-500">
						{t("plans.domainCapHint", { plan: t(`plans.${selectedDomainPlan}`) })}
					</p>
				)}
			</div>
			<div className="space-y-2">
				<Label htmlFor="account-custom-limit">{t("plans.customLimit")}</Label>
				<Input
					id="account-custom-limit"
					type="number"
					min="0.01"
					max={currentUser?.isPrimaryAdmin ? 1000000 : planLimitsGb[selectedDomainPlan]}
					step="any"
					value={customLimitText}
					onChange={(event) => setCustomLimitText(event.target.value)}
					placeholder={t("plans.customLimitPlaceholder", { gb: planLimitsGb[storagePlan] })}
				/>
				<p className="text-xs leading-5 text-neutral-500">
					{currentUser?.isPrimaryAdmin
						? t("plans.customLimitHint", { gb: planLimitsGb[storagePlan] })
						: t("plans.customLimitDomainHint", { gb: planLimitsGb[selectedDomainPlan] })}
				</p>
			</div>
			{canChooseRole && <div className="space-y-2"><Label htmlFor="account-role">{t("accounts.role")}</Label><Select id="account-role" value={role} onChange={(event) => setRole(event.target.value as "admin" | "user")} containerClassName="h-10 w-full bg-white px-0" className="px-3 text-sm"><option value="user">{t("accounts.roleUser")}</option><option value="admin">{t("accounts.roleAdmin")}</option></Select></div>}
			{message && <p role="alert" className="text-sm text-danger-strong">{message}</p>}<Button type="submit" disabled={saving || !domainId || selectedDomainAtLimit}>{saving ? t("accounts.creating") : t("accounts.create")}</Button>
		</fieldset></form></DialogContent></Dialog>
	</div>;
}
