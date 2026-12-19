"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Globe2, LoaderCircle, RefreshCw } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { authFetch } from "@/lib/auth/client";
import type { Domain } from "./types";

type PostfixSyncMode = "auto" | "custom";

type PostfixBridgeStatus = {
  ok: boolean;
  error: string | null;
  mode: PostfixSyncMode;
  myhostname: string;
  mydomain: string;
  publicIp: string;
  ptr: string;
  aRecord: string;
  fcrdnsOk: boolean;
  spamhausZen: string;
  spamhausPbl: string;
  spamhausListed: boolean;
  outbound25Open: boolean;
  appliedRequestAt: string;
  updatedAt: string;
};

type PostfixBridgeSnapshot = {
  available: boolean;
  bridgeDir: string;
  desired: {
    mode: PostfixSyncMode;
    mailHostname: string | null;
    requestedAt: string;
  } | null;
  status: PostfixBridgeStatus | null;
};

async function fetchPostfixStatus(): Promise<PostfixBridgeSnapshot> {
  const res = await authFetch("/api/admin/postfix");
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || "Failed to load Postfix status.");
  }
  return (await res.json()) as PostfixBridgeSnapshot;
}

export default function PostfixSyncCard({ domains }: { domains: Domain[] }) {
  const qc = useQueryClient();
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["admin-postfix"],
    queryFn: fetchPostfixStatus,
    staleTime: 15_000,
  });

  const [mode, setMode] = useState<PostfixSyncMode>("auto");
  const [mailHostname, setMailHostname] = useState("");
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    if (!data || initialized) return;
    const initialMode = data.desired?.mode ?? data.status?.mode ?? "auto";
    const initialHost =
      data.desired?.mailHostname ??
      (data.status?.myhostname && data.status.myhostname !== "mail.local.test" ? data.status.myhostname : "");
    setMode(initialMode);
    setMailHostname(initialHost);
    setInitialized(true);
  }, [data, initialized]);

  const syncMutation = useMutation({
    mutationFn: async (payload: { mode: PostfixSyncMode; mailHostname?: string | null }) => {
      const res = await authFetch("/api/admin/postfix", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => null)) as (PostfixBridgeSnapshot & { error?: string }) | null;
      if (!res.ok) {
        throw new Error(body?.error || "Failed to update Postfix configuration.");
      }
      return body as PostfixBridgeSnapshot;
    },
    onSuccess: (snapshot) => {
      qc.setQueryData(["admin-postfix"], snapshot);
      qc.invalidateQueries({ queryKey: ["domains"] });
    },
  });

  if (isLoading || isError) {
    if (isError) {
      return (
        <div className="rounded-2xl border border-neutral-200 bg-white px-5 py-4 text-sm text-neutral-600">
          {(error as Error).message}
        </div>
      );
    }
    return null;
  }

  if (!data?.available) {
    return (
      <div className="rounded-2xl border border-neutral-200 bg-white px-5 py-4 text-sm text-neutral-600">
        <div className="flex items-center gap-2 font-medium text-neutral-900">
          <Globe2 className="h-4 w-4 text-neutral-500" />
          Postfix & PTR Bridge chưa được kích hoạt trên VPS
        </div>
        <p className="mt-1 text-xs text-neutral-500">
          Chạy <code className="rounded bg-neutral-100 px-1 py-0.5">setup-postfix.sh</code> và mount{" "}
          <code className="rounded bg-neutral-100 px-1 py-0.5">/var/lib/mailflare-postfix:/data/postfix-bridge</code>{" "}
          một lần trên VPS để cấu hình Postfix trực tiếp tại đây.
        </p>
      </div>
    );
  }

  const st = data.status;
  const isDefaultProviderPtr = (host: string) => {
    const normalized = host.trim().toLowerCase().replace(/\.+$/, "");
    return (
      normalized === "static.vnpt.vn" ||
      [
        ".vultrusercontent.com",
        ".linodeusercontent.com",
        ".googleusercontent.com",
        ".compute.amazonaws.com",
        ".clients.your-server.de",
        ".contaboserver.net",
        ".static.vnpt.vn",
      ].some((suffix) => normalized.endsWith(suffix))
    );
  };
  const suggestions = Array.from(
    new Set(
      domains
        .map((d) => `mail.${d.hostname}`)
        .concat(st?.ptr && !isDefaultProviderPtr(st.ptr) ? [st.ptr] : []),
    ),
  );

  const handleSave = () => {
    syncMutation.mutate({
      mode,
      mailHostname: mode === "custom" ? mailHostname.trim() : null,
    });
  };

  const handleRecheck = () => {
    const activeMode = data.desired?.mode ?? mode;
    const activeHost = activeMode === "custom" ? (data.desired?.mailHostname ?? mailHostname.trim()) : null;
    syncMutation.mutate({ mode: activeMode, mailHostname: activeHost });
  };

  return (
    <section className="rounded-2xl border border-neutral-200 bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Globe2 className="h-4 w-4 text-neutral-600" />
            <h2 className="text-sm font-semibold text-neutral-900">Postfix & PTR (Mail Server Hostname)</h2>
          </div>
          <p className="mt-1 text-xs text-neutral-500">
            1 VPS dùng 1 Mail Hostname khớp PTR chung cho tất cả tên miền gửi đi. Thay đổi tại đây sẽ tự động áp dụng lên Postfix của VPS.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={handleRecheck}
          disabled={syncMutation.isPending}
        >
          {syncMutation.isPending ? (
            <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
          )}
          Kiểm tra lại PTR & Blacklist
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-[200px_1fr_auto] sm:items-end">
        <div className="space-y-1.5">
          <Label htmlFor="postfix-mode" className="text-xs">Chế độ hostname</Label>
          <Select
            id="postfix-mode"
            value={mode}
            onChange={(e) => setMode(e.target.value as PostfixSyncMode)}
            containerClassName="h-9 rounded-md bg-white px-0"
            className="px-3 text-sm"
          >
            <option value="auto">Tự nhận theo PTR</option>
            <option value="custom">Chỉ định thủ công</option>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="postfix-hostname" className="text-xs">Mail Hostname (myhostname / HELO)</Label>
          <Input
            id="postfix-hostname"
            value={mode === "auto" ? (st?.ptr || mailHostname || "Tự động theo PTR của VPS") : mailHostname}
            onChange={(e) => setMailHostname(e.target.value)}
            disabled={mode === "auto"}
            placeholder="mail.example.com"
            className="h-9"
          />
        </div>

        <Button
          onClick={handleSave}
          disabled={syncMutation.isPending || (mode === "custom" && !mailHostname.trim())}
          className="h-9"
        >
          {syncMutation.isPending ? "Đang áp dụng..." : "Lưu & Áp dụng Postfix"}
        </Button>
      </div>

      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-neutral-500">
          <span>Gợi ý nhanh:</span>
          {suggestions.map((host) => (
            <button
              key={host}
              type="button"
              onClick={() => {
                setMode("custom");
                setMailHostname(host);
              }}
              className="rounded-md border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-xs text-neutral-700 hover:bg-neutral-100"
            >
              {host}
            </button>
          ))}
        </div>
      )}

      {(syncMutation.isError || st?.error) && (
        <div className="rounded-xl bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
          {syncMutation.isError ? (syncMutation.error as Error).message : st?.error}
        </div>
      )}

      {st && (
        <div className="grid gap-2.5 rounded-xl bg-neutral-50 p-3.5 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <div className="text-neutral-500">IP Public / PTR hiện tại</div>
            <div className="mt-1 font-medium text-neutral-900">
              {st.publicIp || "—"} → {st.ptr || "Chưa có PTR"}
            </div>
          </div>

          <div>
            <div className="text-neutral-500">Postfix đang chạy</div>
            <div className="mt-1 font-medium text-neutral-900">
              {st.myhostname || "—"} ({st.mydomain || "—"})
            </div>
          </div>

          <div>
            <div className="text-neutral-500">FCrDNS (PTR ↔ A)</div>
            <div className="mt-1 flex items-center gap-1.5">
              <Badge variant={st.fcrdnsOk ? "success" : "warning"}>
                {st.fcrdnsOk ? (
                  <span className="inline-flex items-center gap-1">
                    <Check className="h-3 w-3" /> Khớp
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <AlertTriangle className="h-3 w-3" /> Chưa khớp
                  </span>
                )}
              </Badge>
              {!st.fcrdnsOk && st.aRecord && (
                <span className="text-neutral-500">A={st.aRecord}</span>
              )}
            </div>
          </div>

          <div>
            <div className="text-neutral-500">Spamhaus & Port 25</div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {(() => {
                const tokens = `${st.spamhausZen} ${st.spamhausPbl}`.split(/\s+/).filter(Boolean);
                const isRealListing = tokens.some((code) => /^127\.0\.0\.(?:[2-9]|1[01])$/.test(code));
                const isQueryError = !isRealListing && tokens.some((code) => code.startsWith("127.255.255."));
                return (
                  <>
                    <Badge variant={isRealListing ? "warning" : isQueryError ? "secondary" : "success"}>
                      {isRealListing
                        ? "Dính Spamhaus"
                        : isQueryError
                          ? "Spamhaus chặn DNS công cộng"
                          : "Spamhaus sạch"}
                    </Badge>
                    <Badge variant={st.outbound25Open ? "success" : "warning"}>
                      {st.outbound25Open ? "Port 25 mở" : "Port 25 chặn"}
                    </Badge>
                    {(isRealListing || isQueryError) && (
                      <a
                        href="https://check.spamhaus.org/"
                        target="_blank"
                        rel="noreferrer"
                        className="text-blue-600 underline hover:text-blue-700"
                      >
                        {isRealListing ? "Gỡ PBL" : "Kiểm tra thủ công"}
                      </a>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {st?.updatedAt && (
        <div className="text-[11px] text-neutral-400">
          Cập nhật lần cuối: {new Date(st.updatedAt).toLocaleString()}
        </div>
      )}
    </section>
  );
}
