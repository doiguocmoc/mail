"use client";

import { useEffect, useState } from "react";
import { useSidebar } from "./sidebar-state";
import { useShortcuts } from "./shortcuts";
import { Keyboard } from "@/components/icons";
import { useLanguage } from "./language-provider";
import { authFetch } from "@/lib/auth/client";
import { formatDriveSize } from "@/lib/drive/utils";

type SidebarStorageUsage = {
	used: number;
	limit: number;
};

export function SidebarFooter() {
	const { t } = useLanguage();
	const { minimal } = useSidebar();
	const { openHelpModal, shortcutsEnabled, shortcutsPreferenceLoading } = useShortcuts();
	if (minimal) return null;

  return (
    <div className="px-3 pt-3 flex flex-col gap-2">
      {shortcutsEnabled && !shortcutsPreferenceLoading && (
        <button
          type="button"
          onClick={openHelpModal}
          className="flex items-center justify-between w-full px-2.5 py-1.5 text-xs text-neutral-500 hover:text-neutral-800 hover:bg-neutral-200/60 rounded-lg transition-colors"
        >
          <span className="flex items-center gap-1.5">
            <Keyboard className="w-3.5 h-3.5 text-neutral-400" />
            {t("navigation.shortcuts")}
          </span>
          <kbd className="px-1.5 py-0.5 font-mono text-[10px] bg-white border border-neutral-200 rounded text-neutral-500 shadow-2xs">
            ?
          </kbd>
        </button>
      )}
      <PoweredBy />
      <SidebarStorageBar />
    </div>
  );
}

function SidebarStorageBar() {
	const { t } = useLanguage();
	const [usage, setUsage] = useState<SidebarStorageUsage | null>(null);

	useEffect(() => {
		let active = true;
		const load = () => {
			void authFetch("/api/storage/usage", { redirectOnUnauthorized: false, cache: "no-store" })
				.then(async (response) => {
					if (!response.ok || !active) return;
					const data = (await response.json()) as Partial<SidebarStorageUsage>;
					if (active && typeof data.used === "number" && typeof data.limit === "number") {
						setUsage({ used: data.used, limit: data.limit });
					}
				})
				.catch(() => undefined);
		};
		load();
		window.addEventListener("focus", load);
		return () => {
			active = false;
			window.removeEventListener("focus", load);
		};
	}, []);

	if (!usage || usage.limit <= 0) return null;
	const percent = Math.min(100, Math.round((usage.used / usage.limit) * 100));
	const barColor = percent >= 90 ? "bg-red-500" : percent >= 75 ? "bg-amber-500" : "bg-blue-600";

	return (
		<div className="px-1 pt-0.5 space-y-1">
			<div
				role="progressbar"
				aria-label={t("plans.label")}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={percent}
				className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-200"
			>
				<div className={`h-full rounded-full transition-[width] ${barColor}`} style={{ width: `${percent}%` }} />
			</div>
			<p className="text-[11px] text-neutral-500">
				{t("plans.sidebarUsage", { used: formatDriveSize(usage.used), total: formatDriveSize(usage.limit) })}
			</p>
		</div>
	);
}

/** The "Powered by LBK Mail vX" credit, shared by the mail and Drive sidebars. */
export function PoweredBy({ className = "px-1" }: { className?: string }) {
	const { t } = useLanguage();
	return (
      <p className={`${className} text-[11px] text-neutral-500`}>
        {t("navigation.poweredBy")}{" "}
        <a
          href="https://facebook.com/letuan.dgm"
          target="_blank"
          className="hover:underline text-neutral-500"
          rel="noreferrer"
        >
          LBK Mail v0.1.0
        </a>
      </p>
	);
}
