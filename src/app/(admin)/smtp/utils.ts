import { authFetch } from "@/lib/auth/client";
import type { PublicSmtpSettings, SmtpSecurity } from "@/lib/smtp-settings";

export type SmtpSavePayload = {
	host: string;
	port: number | null;
	security: SmtpSecurity;
	username: string;
	password?: string;
	clearPassword?: boolean;
	smtpUrl?: string;
};

export type SmtpTestPayload = {
	host: string;
	port: number | null;
	security: SmtpSecurity;
	username: string;
	password?: string;
	clearPassword?: boolean;
};

export async function loadSmtpSettings(): Promise<PublicSmtpSettings> {
	const response = await authFetch("/api/admin/smtp", { cache: "no-store" });
	const data = (await response.json().catch(() => null)) as (PublicSmtpSettings & { error?: string }) | null;
	if (!response.ok || !data) {
		throw new Error(data?.error ?? "Could not load SMTP settings");
	}
	return data;
}

export async function saveSmtpSettings(payload: SmtpSavePayload): Promise<PublicSmtpSettings> {
	const response = await authFetch("/api/admin/smtp", {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	const data = (await response.json().catch(() => null)) as (PublicSmtpSettings & { error?: string }) | null;
	if (!response.ok || !data) {
		throw new Error(data?.error ?? "Could not save SMTP settings");
	}
	return data;
}

export async function resetSmtpSettings(): Promise<PublicSmtpSettings> {
	const response = await authFetch("/api/admin/smtp", {
		method: "DELETE",
	});
	const data = (await response.json().catch(() => null)) as (PublicSmtpSettings & { error?: string }) | null;
	if (!response.ok || !data) {
		throw new Error(data?.error ?? "Could not reset SMTP settings");
	}
	return data;
}

export async function testSmtpConnection(payload: SmtpTestPayload): Promise<{ ok: true } | { ok: false; error: string }> {
	const response = await authFetch("/api/admin/smtp/test", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
	if (response.ok && data?.ok) return { ok: true };
	return { ok: false, error: data?.error ?? "SMTP connection test failed" };
}
