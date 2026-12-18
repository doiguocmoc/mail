import { useState } from "react";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { normalizeStoragePlan, STORAGE_PLANS, STORAGE_PLAN_GB, type StoragePlan } from "@/lib/plans";
import { dnsAuthDescriptions, domainSetupRecords, getDnsAuthItemClass } from "./utils";
import { ROW_GRID, StatusBadge, StatusRow } from "./status-row";
import DnsRecordTable from "./DnsRecordTable";
import { toDnsTableRecord } from "./dns-record-utils";
import { SetupSnapshotContext } from "./setup-snapshot-context";
import ReceivingSetupSection from "./ReceivingSetupSection";
import SendingSetupSection from "./SendingSetupSection";
import DomainWebmailLink from "./DomainWebmailLink";
import DomainBrandingSection from "./DomainBrandingSection";
import { PluginSlot } from "@/plugins/plugin-slot";
import { defaultReceivingCopy } from "./platform-utils";
import type { DnsAuthRecord, DomainDnsDetailsProps } from "./types";

export default function DomainDnsDetails({
	mailOff = false,
	domain,
	dns,
	onSetup,
	setupRecord,
	setupMessage,
	onSendingProviderChange,
	sendingProviderBusy,
	sendingProviderMessage,
	onReceivingProviderChange,
	receivingProviderBusy,
	receivingProviderMessage,
	platform,
	onRecheck,
	recheckVersion,
	canEditPlan = false,
	planLimitsGb,
	onPlanChange,
	changingPlan = false,
}: DomainDnsDetailsProps) {
	const { t } = useLanguage();
	const audit = dns.audit;
	const [rechecking, setRechecking] = useState(false);
	async function recheck() {
		setRechecking(true);
		try { await onRecheck(); } catch { /* reported */ } finally { setRechecking(false); }
	}
	const byHand = true;
	const setupRecords = domainSetupRecords(domain);
	const manualRecords = dns.routing.missing.filter((record) =>
		record.type === "MX" ? setupRecords.includes("mx") : !record.content?.startsWith("v=spf1") || setupRecords.includes("spf"),
	);
	const routingOk = audit?.mx.status === "ok";
	const routingLabel = t(audit?.mx.status === "ok" ? "dns.found" : audit?.mx.status === "missing" ? "dns.missing" : "dns.notVerified");

	const auditRow = (record: DnsAuthRecord) => {
		if (!audit) return null;
		const item = audit[record];
		const ok = item.status === "ok";
		return (
			<li key={record} className={`${ROW_GRID} ${getDnsAuthItemClass(item.status)}`}>
				<StatusBadge ok={ok} tone={item.status === "missing" ? "red" : "neutral"} />
				<span className="min-w-0">
					<span className="block font-medium text-neutral-900">{t("domains.recordLabel", { label: item.label })}</span>
					<span className="block text-xs text-neutral-500">{t(dnsAuthDescriptions[record])}</span>
				</span>
				{ok ? (
					<span className="min-w-0 break-all text-neutral-500">{item.found.length > 0 ? item.found.join(", ") : item.name}</span>
				) : byHand ? (
					<span className="min-w-0 break-all text-neutral-500">{item.name}</span>
				) : (
					<Button
						variant="outline"
						size="sm"
						className="shrink-0 bg-white"
						disabled={setupRecord === record}
						title={t("domains.createRecord", { label: item.label })}
						onClick={() => onSetup?.(record)}
					>
						{setupRecord === record ? t("domains.settingUp") : t("domains.setup")}
					</Button>
				)}
			</li>
		);
	};

	const receivingCopy = defaultReceivingCopy(platform);
	const defaultReceiving = (
		<ul className="space-y-2">
			<StatusRow ok={routingOk} title={t(receivingCopy.titleKey)} hint={t(receivingCopy.descriptionKey)}>
				{routingLabel}
			</StatusRow>
		</ul>
	);

	if (mailOff) {
		return (
			<div className="px-4 pb-4 pt-4 text-sm text-fg-muted sm:px-5 sm:pb-5">
				{t("domains.mailOff")}
			</div>
		);
	}

	return (
		<SetupSnapshotContext.Provider value={dns.setup}>
		<div className="px-4 pb-4 pt-4 sm:px-5 sm:pb-5">
			<DomainWebmailLink
				domainId={domain.id}
				hostname={domain.hostname}
				webmailHostname={domain.webmailHostname}
				webmailSslEnabled={domain.webmailSslEnabled}
			/>
			<DomainBrandingSection
				domainId={domain.id}
				hostname={domain.hostname}
				webmailHostname={domain.webmailHostname}
				brandAppName={domain.brandAppName}
				hasCustomIcon={Boolean(domain.brandIconKey)}
				hasCustomFavicon={Boolean(domain.brandFaviconKey)}
			/>
			{(() => {
				const currentPlan = normalizeStoragePlan(domain.storagePlan);
				const limitsGb = planLimitsGb ?? STORAGE_PLAN_GB;
				return (
					<div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3">
						<div className="min-w-0">
							<p className="text-sm font-medium text-neutral-900">{t("plans.label")}</p>
							<p className="mt-0.5 text-xs text-neutral-500">
								{canEditPlan ? t("plans.domainHint") : t("plans.onlyPrimaryDomain")}
							</p>
						</div>
						{canEditPlan && onPlanChange ? (
							<Select
								aria-label={t("plans.label")}
								value={currentPlan}
								disabled={changingPlan}
								onChange={(event) => void onPlanChange(domain.id, event.target.value as StoragePlan)}
								containerClassName="h-9 shrink-0 rounded-md bg-white px-0"
								className="px-3 text-sm"
							>
								{STORAGE_PLANS.map((plan) => (
									<option key={plan} value={plan}>
										{t("plans.option", { name: t(`plans.${plan}`), gb: limitsGb[plan] })}
									</option>
								))}
							</Select>
						) : (
							<span className="text-sm font-medium text-neutral-700">
								{t("plans.option", { name: t(`plans.${currentPlan}`), gb: limitsGb[currentPlan] })}
							</span>
						)}
					</div>
				);
			})()}
			{audit && (
				<section>
					<div className="flex items-center justify-between gap-4">
						<div className="min-w-0">
							<h2 className="text-base font-semibold text-neutral-900">{t("domains.setupTitle")}</h2>
							<p className="mt-0.5 text-sm text-neutral-500">
								{t("domains.setupDescription")}
							</p>
						</div>
						<Button variant="secondary" className="shrink-0 text-sm" disabled={rechecking} onClick={() => void recheck()}>
							{rechecking ? t("domains.checking") : t("domains.recheckDns")}
						</Button>
					</div>
					<ul className="mt-3 space-y-2">
						{setupRecords.map(auditRow)}
					</ul>
					<p className="mt-3 text-xs text-neutral-500">
						{t("domains.manualDnsNote")}
					</p>
					{manualRecords.length > 0 && (
						<DnsRecordTable className="mt-2" rowClassName="bg-neutral-50" hostname={domain.hostname} records={manualRecords.map(toDnsTableRecord)} />
					)}
					{setupMessage && <p role="alert" className="text-xs text-red-600">{setupMessage}</p>}
				</section>
			)}
			{!domain.sendAs && <ReceivingSetupSection
				key={`receiving-${recheckVersion}`}
				domain={domain}
				platform={platform}
				onChange={onReceivingProviderChange}
				busy={receivingProviderBusy}
				message={receivingProviderMessage}
				defaultConfig={defaultReceiving}
				defaultOk={routingOk}
			/>}
			<SendingSetupSection
				key={`sending-${recheckVersion}`}
				domain={domain}
				platform={platform}
				onChange={onSendingProviderChange}
				busy={sendingProviderBusy}
				message={sendingProviderMessage}
			/>
			<PluginSlot name="domains.detail" domain={domain} runtime={platform.runtime} />
		</div>
		</SetupSnapshotContext.Provider>
	);
}
