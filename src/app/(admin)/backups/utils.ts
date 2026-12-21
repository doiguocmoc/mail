import { authFetch } from "@/lib/auth/client";
import { formatUserDate } from "@/lib/time/utils";
import type {
	BackupDriveTarget,
	BackupItem,
	BackupGoogleOAuth,
	BackupsResponse,
	BackupSettings,
	DomainBackupOAuth,
	DomainBackupSettings,
	DomainBackupsResponse,
} from "./types";
import { prepareUpload } from "@/lib/uploads/client";
import type { RestorePreview } from "@/lib/backups/preview";

export const WEEKDAYS = [
	{ value: 0, labelKey: "weekday.0" as const },
	{ value: 1, labelKey: "weekday.1" as const },
	{ value: 2, labelKey: "weekday.2" as const },
	{ value: 3, labelKey: "weekday.3" as const },
	{ value: 4, labelKey: "weekday.4" as const },
	{ value: 5, labelKey: "weekday.5" as const },
	{ value: 6, labelKey: "weekday.6" as const },
];

export async function fetchBackups(): Promise<BackupsResponse> {
	const response = await authFetch("/api/backups");
	const data = (await response.json()) as BackupsResponse & { error?: string };
	if (!response.ok) throw new Error(data.error ?? "Failed to load backups");
	return data;
}

export async function saveBackupSettings(settings: BackupSettings): Promise<void> {
	const response = await authFetch("/api/backups", {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(settings),
	});
	const data = (await response.json()) as { error?: string };
	if (!response.ok) throw new Error(data.error ?? "Failed to save backup settings");
}

export async function startBackup(): Promise<void> {
	const response = await authFetch("/api/backups", { method: "POST" });
	const data = (await response.json()) as { error?: string };
	if (!response.ok) throw new Error(data.error ?? "Failed to run backup");
}

export async function removeBackup(id: string): Promise<void> {
	const response = await authFetch(`/api/backups/${id}`, { method: "DELETE" });
	const data = (await response.json()) as { error?: string };
	if (!response.ok) throw new Error(data.error ?? "Failed to delete backup");
}

export async function saveGoogleClient(input: { clientId: string; clientSecret: string }): Promise<BackupGoogleOAuth> {
	const response = await authFetch("/api/backups/drive/oauth/config", {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(input),
	});
	const data = (await response.json().catch(() => ({}))) as BackupGoogleOAuth & { error?: string };
	if (!response.ok) throw new Error(data.error ?? `Failed to save Google OAuth settings (${response.status})`);
	return data;
}

export function googleDriveConnectUrl(input: { name?: string; folder?: string; subfolder?: string }): string {
	const params = new URLSearchParams();
	if (input.name?.trim()) params.set("name", input.name.trim());
	if (input.folder?.trim()) params.set("folder", input.folder.trim());
	if (input.subfolder?.trim()) params.set("subfolder", input.subfolder.trim());
	const query = params.toString();
	return `/api/backups/drive/oauth/start${query ? `?${query}` : ""}`;
}

export async function updateDriveTarget(
	id: string,
	patch: { name?: string; folderId?: string; subfolder?: string | null; enabled?: boolean },
): Promise<BackupDriveTarget> {
	const response = await authFetch(`/api/backups/drive/targets/${encodeURIComponent(id)}`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(patch),
	});
	const data = (await response.json()) as { target?: BackupDriveTarget; error?: string };
	if (!response.ok || !data.target) throw new Error(data.error ?? "Failed to update Google Drive");
	return data.target;
}

export async function deleteDriveTarget(id: string): Promise<void> {
	const response = await authFetch(`/api/backups/drive/targets/${encodeURIComponent(id)}`, { method: "DELETE" });
	const data = (await response.json()) as { error?: string };
	if (!response.ok) throw new Error(data.error ?? "Failed to remove Google Drive");
}

export async function testDriveTarget(id: string): Promise<{ target: BackupDriveTarget; folderName: string | null }> {
	const response = await authFetch(`/api/backups/drive/targets/${encodeURIComponent(id)}/test`, { method: "POST" });
	const data = (await response.json()) as { target?: BackupDriveTarget; folderName?: string | null; error?: string };
	if (!response.ok || !data.target) throw new Error(data.error ?? "Google Drive connection failed");
	return { target: data.target, folderName: data.folderName ?? null };
}

export async function previewRestore(file: File): Promise<RestorePreview> {
	const form = new FormData();
	form.set("backup", file);
	const upload = await prepareUpload(form);
	const response = await authFetch("/api/backups/restore/preview", { method: "POST", ...upload });
	const data = (await response.json()) as { error?: string; preview?: RestorePreview };
	if (!response.ok || !data.preview) throw new Error(data.error ?? "Failed to read the backup");
	return data.preview;
}

/** Restores after the preview: `choices` carries the preview's token and the answer to every conflict. */
export async function restoreBackup(file: File, choices: Record<string, unknown>): Promise<{ missingFiles: string[] }> {
	const form = new FormData();
	form.set("backup", file);
	form.set("choices", JSON.stringify(choices));
	const upload = await prepareUpload(form);
	const response = await authFetch("/api/backups/restore", { method: "POST", ...upload });
	const data = (await response.json()) as { error?: string; missingFiles?: string[] };
	if (!response.ok) throw new Error(data.error ?? "Failed to restore backup");
	// A full restore replaced the sessions too: sign in again. One app's restore leaves them.
	if (!choices.onlyApp) window.location.assign("/login");
	return { missingFiles: data.missingFiles ?? [] };
}

export async function downloadBackup(backup: BackupItem): Promise<void> {
	const response = await authFetch(`/api/backups/${backup.id}/download`);
	if (!response.ok) {
		const data = (await response.json()) as { error?: string };
		throw new Error(data.error ?? "Failed to download backup");
	}
	const blob = await response.blob();
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = backup.filename ?? `${backup.id}.sql`;
	document.body.appendChild(link);
	link.click();
	link.remove();
	URL.revokeObjectURL(url);
}

export function formatBackupDate(value: string | null): string {
	if (!value) return "-";
	return formatUserDate(value, {
		dateStyle: "medium",
		timeStyle: "short",
	});
}

export function formatBackupSize(value: number | null): string {
	if (value === null) return "-";
	if (value < 1024) return `${value} B`;
	if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
	return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export function getStatusClass(status: BackupItem["status"]): string {
	if (status === "completed") return "border-green-200 bg-green-50 text-green-700";
	if (status === "failed") return "border-red-200 bg-red-50 text-red-700";
	if (status === "running") return "border-blue-200 bg-blue-50 text-blue-700";
	return "border-amber-200 bg-amber-50 text-amber-700";
}

export async function fetchDomainBackups(): Promise<DomainBackupsResponse> {
	const response = await authFetch("/api/backups/domains");
	const data = (await response.json()) as DomainBackupsResponse & { error?: string };
	if (!response.ok) throw new Error(data.error ?? "Failed to load domain backups");
	return data;
}

export async function saveDomainBackupSettings(
	domainId: string,
	settings: Pick<DomainBackupSettings, "enabled" | "scheduleType" | "scheduleValue" | "maxBackups">,
): Promise<DomainBackupSettings> {
	const response = await authFetch(`/api/backups/domains/${encodeURIComponent(domainId)}`, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(settings),
	});
	const data = (await response.json()) as { settings?: DomainBackupSettings; error?: string };
	if (!response.ok || !data.settings) throw new Error(data.error ?? "Failed to save domain backup settings");
	return data.settings;
}

export async function startDomainBackup(domainId: string): Promise<{ filename: string; size: number; uploaded: number }> {
	const response = await authFetch(`/api/backups/domains/${encodeURIComponent(domainId)}`, { method: "POST" });
	const data = (await response.json()) as { filename?: string; size?: number; uploaded?: number; error?: string };
	if (!response.ok) throw new Error(data.error ?? "Failed to run domain backup");
	return { filename: data.filename ?? "", size: data.size ?? 0, uploaded: data.uploaded ?? 0 };
}

export async function saveDomainGoogleClient(
	domainId: string,
	input: { clientId: string; clientSecret: string },
): Promise<DomainBackupOAuth> {
	const response = await authFetch(`/api/backups/domains/${encodeURIComponent(domainId)}/drive/oauth/config`, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(input),
	});
	const data = (await response.json().catch(() => ({}))) as { googleOAuth?: DomainBackupOAuth; error?: string };
	if (!response.ok || !data.googleOAuth) {
		throw new Error(data.error ?? `Failed to save Google OAuth settings (${response.status})`);
	}
	return data.googleOAuth;
}

export function domainGoogleDriveConnectUrl(
	domainId: string,
	input: { name?: string; folder?: string; subfolder?: string },
): string {
	const params = new URLSearchParams();
	if (input.name?.trim()) params.set("name", input.name.trim());
	if (input.folder?.trim()) params.set("folder", input.folder.trim());
	if (input.subfolder?.trim()) params.set("subfolder", input.subfolder.trim());
	const query = params.toString();
	return `/api/backups/domains/${encodeURIComponent(domainId)}/drive/oauth/start${query ? `?${query}` : ""}`;
}

export async function updateDomainDriveTarget(
	domainId: string,
	id: string,
	patch: { name?: string; folderId?: string; subfolder?: string | null; enabled?: boolean },
): Promise<BackupDriveTarget> {
	const response = await authFetch(
		`/api/backups/domains/${encodeURIComponent(domainId)}/drive/targets/${encodeURIComponent(id)}`,
		{
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(patch),
		},
	);
	const data = (await response.json()) as { target?: BackupDriveTarget; error?: string };
	if (!response.ok || !data.target) throw new Error(data.error ?? "Failed to update Google Drive");
	return data.target;
}

export async function deleteDomainDriveTarget(domainId: string, id: string): Promise<void> {
	const response = await authFetch(
		`/api/backups/domains/${encodeURIComponent(domainId)}/drive/targets/${encodeURIComponent(id)}`,
		{ method: "DELETE" },
	);
	const data = (await response.json()) as { error?: string };
	if (!response.ok) throw new Error(data.error ?? "Failed to remove Google Drive");
}

export async function testDomainDriveTarget(
	domainId: string,
	id: string,
): Promise<{ target: BackupDriveTarget; folderName: string | null }> {
	const response = await authFetch(
		`/api/backups/domains/${encodeURIComponent(domainId)}/drive/targets/${encodeURIComponent(id)}/test`,
		{ method: "POST" },
	);
	const data = (await response.json()) as { target?: BackupDriveTarget; folderName?: string | null; error?: string };
	if (!response.ok || !data.target) throw new Error(data.error ?? "Google Drive connection failed");
	return { target: data.target, folderName: data.folderName ?? null };
}
