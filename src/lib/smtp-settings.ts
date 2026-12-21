import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { appSettings } from "@/db/schema";
import { isMissingColumnError, isMissingTableError } from "@/lib/database-errors";
import { getNodeEnv, isNodeRuntime } from "@/lib/runtime";

export type SmtpSecurity = "tls" | "starttls" | "none";

export const DEFAULT_SMTP_PORTS: Record<SmtpSecurity, number> = {
	tls: 465,
	starttls: 587,
	none: 25,
};

export type StoredSmtpConfig = {
	host: string | null;
	port: number | null;
	security: SmtpSecurity;
	username: string | null;
	/** Plain text or `enc1.<iv>.<ciphertext>` when encrypted with LBKMAIL_ENCRYPTION_KEY. */
	password: string | null;
	/** Optional SMTP_URL override for the core mailer (forwarding rules / system mail). */
	smtpUrl: string | null;
};

export type EffectiveSmtpConfig = {
	host: string;
	port: number | null;
	security: SmtpSecurity;
	username: string;
	password: string;
	smtpUrl: string;
};

export type PublicSmtpSettings = {
	source: "saved" | "env" | "none";
	configured: boolean;
	host: string;
	port: number | null;
	security: SmtpSecurity;
	username: string;
	hasPassword: boolean;
	passwordSource: "saved" | "env" | "none";
	encrypted: boolean;
	/** Masked SMTP_URL (credentials replaced with `***` if present). */
	smtpUrl: string;
	hasSmtpUrlPassword: boolean;
	smtpUrlSource: "saved" | "env" | "none";
	envDefaults: {
		host: string;
		port: number | null;
		security: SmtpSecurity;
		username: string;
		hasPassword: boolean;
		smtpUrl: string;
	};
};

export type SmtpInputParseResult =
	| { ok: true; value: { host: string | null; port: number | null; security: SmtpSecurity; username: string | null; password?: string | null; smtpUrl?: string | null } }
	| { ok: false; error: string };

const MIN_SECRET_LENGTH = 16;
const SMTP_SECRET_CONTEXT = "admin-smtp:password";
const SMTP_URL_SECRET_CONTEXT = "admin-smtp:url";
const SECRET_PREFIX = "enc1.";

const processEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;

/** Environment snapshot taken before any Admin -> SMTP override is applied. */
const envDefaults = {
	SMTP_HOST: processEnv?.SMTP_HOST?.trim() || undefined,
	SMTP_PORT: processEnv?.SMTP_PORT?.trim() || undefined,
	SMTP_SECURITY: processEnv?.SMTP_SECURITY?.trim() || undefined,
	SMTP_USER: processEnv?.SMTP_USER?.trim() || undefined,
	SMTP_PASSWORD: processEnv?.SMTP_PASSWORD || undefined,
	SMTP_URL: processEnv?.SMTP_URL?.trim() || undefined,
};

export function normalizeSmtpSecurity(value: string | null | undefined): SmtpSecurity {
	const raw = (value ?? "").trim().toLowerCase();
	if (raw === "tls" || raw === "starttls" || raw === "none") return raw;
	return "starttls";
}

export function parseSmtpPort(value: string | number | null | undefined): number | null {
	if (value === null || value === undefined || value === "") return null;
	const num = typeof value === "number" ? value : Number(String(value).trim());
	if (!Number.isInteger(num) || num < 1 || num > 65535) return null;
	return num;
}

export function maskSmtpUrl(value: string | null | undefined): { url: string; hasPassword: boolean } {
	const raw = value?.trim() ?? "";
	if (!raw) return { url: "", hasPassword: false };
	try {
		const parsed = new URL(raw);
		const hasPassword = Boolean(parsed.password);
		if (hasPassword) parsed.password = "********";
		return { url: parsed.toString().replace(/\/$/, ""), hasPassword };
	} catch {
		return { url: raw, hasPassword: false };
	}
}

export function isValidSmtpUrl(value: string): boolean {
	try {
		const parsed = new URL(value);
		return (parsed.protocol === "smtp:" || parsed.protocol === "smtps:") && Boolean(parsed.hostname);
	} catch {
		return false;
	}
}

export function isValidSmtpHost(value: string): boolean {
	if (!value || value.length > 253) return false;
	if (/[\s/\\@]/.test(value)) return false;
	return true;
}

function encryptionSecret(env: AppEnv): string | null {
	const key = env.LBKMAIL_ENCRYPTION_KEY || env.MCP_ENCRYPTION_KEY;
	return key && key.length >= MIN_SECRET_LENGTH ? key : null;
}

export function isSmtpEncryptionAvailable(env: AppEnv): boolean {
	return encryptionSecret(env) !== null;
}

async function deriveKey(secret: string): Promise<CryptoKey> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
	return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
const fromBase64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));

export async function sealSmtpSecret(env: AppEnv, plaintext: string, context = SMTP_SECRET_CONTEXT): Promise<string> {
	const secret = encryptionSecret(env);
	if (!secret) return plaintext;
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const data = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(context) },
		await deriveKey(secret),
		new TextEncoder().encode(plaintext),
	);
	return `${SECRET_PREFIX}${toBase64(iv)}.${toBase64(new Uint8Array(data))}`;
}

export async function openSmtpSecret(env: AppEnv, stored: string, context = SMTP_SECRET_CONTEXT): Promise<string> {
	if (!stored.startsWith(SECRET_PREFIX)) return stored;
	const secret = encryptionSecret(env);
	if (!secret) {
		throw new Error("The saved SMTP secret is encrypted, but LBKMAIL_ENCRYPTION_KEY is not set on the server.");
	}
	const [iv, data] = stored.slice(SECRET_PREFIX.length).split(".");
	if (!iv || !data) throw new Error("Unreadable saved SMTP secret.");
	try {
		const plain = await crypto.subtle.decrypt(
			{ name: "AES-GCM", iv: fromBase64(iv), additionalData: new TextEncoder().encode(context) },
			await deriveKey(secret),
			fromBase64(data),
		);
		return new TextDecoder().decode(plain);
	} catch {
		throw new Error("The saved SMTP secret cannot be decrypted. LBKMAIL_ENCRYPTION_KEY may have changed; enter it again.");
	}
}

export function validateSmtpInput(input: {
	host?: string | null;
	port?: number | string | null;
	security?: string | null;
	username?: string | null;
	password?: string | null;
	clearPassword?: boolean;
	smtpUrl?: string | null;
}): SmtpInputParseResult {
	const host = typeof input.host === "string" ? input.host.trim() : "";
	if (host && !isValidSmtpHost(host)) {
		return { ok: false, error: "Enter a valid SMTP hostname or IP address without protocol or spaces." };
	}
	const rawSecurity = (input.security ?? "starttls").trim().toLowerCase();
	if (rawSecurity !== "tls" && rawSecurity !== "starttls" && rawSecurity !== "none") {
		return { ok: false, error: "SMTP security must be tls, starttls or none." };
	}
	let port: number | null = null;
	if (input.port !== undefined && input.port !== null && String(input.port).trim() !== "") {
		port = parseSmtpPort(input.port);
		if (port === null) return { ok: false, error: "SMTP port must be a whole number between 1 and 65535." };
	}
	const username = typeof input.username === "string" ? input.username.trim() || null : null;
	let smtpUrl: string | null | undefined = undefined;
	if (input.smtpUrl !== undefined) {
		const rawUrl = typeof input.smtpUrl === "string" ? input.smtpUrl.trim() : "";
		if (!rawUrl) smtpUrl = null;
		else if (!isValidSmtpUrl(rawUrl)) return { ok: false, error: "SMTP URL must start with smtp:// or smtps:// and include a host." };
		else smtpUrl = rawUrl;
	}
	const password = input.clearPassword
		? null
		: typeof input.password === "string" && input.password.length > 0
			? input.password
			: undefined;
	return {
		ok: true,
		value: {
			host: host || null,
			port,
			security: rawSecurity,
			username,
			...(password !== undefined ? { password } : {}),
			...(smtpUrl !== undefined ? { smtpUrl } : {}),
		},
	};
}

/** Loads raw stored SMTP configuration JSON from `app_settings` without decrypting. */
async function readRawStoredSmtp(env: AppEnv): Promise<StoredSmtpConfig | null> {
	try {
		const [row] = await getDb(env)
			.select({ smtpConfig: appSettings.smtpConfig })
			.from(appSettings)
			.where(eq(appSettings.id, "default"))
			.limit(1);
		if (!row?.smtpConfig) return null;
		const parsed = JSON.parse(row.smtpConfig) as Partial<StoredSmtpConfig>;
		return {
			host: typeof parsed.host === "string" && parsed.host.trim() ? parsed.host.trim() : null,
			port: parseSmtpPort(parsed.port),
			security: normalizeSmtpSecurity(parsed.security),
			username: typeof parsed.username === "string" && parsed.username.trim() ? parsed.username.trim() : null,
			password: typeof parsed.password === "string" && parsed.password.length > 0 ? parsed.password : null,
			smtpUrl: typeof parsed.smtpUrl === "string" && parsed.smtpUrl.trim() ? parsed.smtpUrl.trim() : null,
		};
	} catch (error) {
		if (isMissingColumnError(error) || isMissingTableError(error)) return null;
		return null;
	}
}

/** Loads stored SMTP configuration from `app_settings` and decrypts saved secrets. */
export async function loadStoredSmtpConfig(env: AppEnv): Promise<EffectiveSmtpConfig | null> {
	const raw = await readRawStoredSmtp(env);
	if (!raw) return null;
	let password = "";
	if (raw.password) {
		try {
			password = await openSmtpSecret(env, raw.password, SMTP_SECRET_CONTEXT);
		} catch (error) {
			console.error("Failed to decrypt saved SMTP password:", error instanceof Error ? error.message : error);
			password = "";
		}
	}
	let smtpUrl = "";
	if (raw.smtpUrl) {
		try {
			smtpUrl = await openSmtpSecret(env, raw.smtpUrl, SMTP_URL_SECRET_CONTEXT);
		} catch (error) {
			console.error("Failed to decrypt saved SMTP URL:", error instanceof Error ? error.message : error);
			smtpUrl = "";
		}
	}
	return {
		host: raw.host ?? "",
		port: raw.port,
		security: raw.security,
		username: raw.username ?? "",
		password,
		smtpUrl,
	};
}

/**
 * Saves SMTP settings to `app_settings.smtp_config`.
 * - Passing `password: undefined` keeps the previously saved password (if any).
 * - Passing `password: null` clears the saved password.
 * - Passing `smtpUrl: undefined` keeps the previously saved SMTP_URL (if any).
 */
export async function saveStoredSmtpConfig(
	env: AppEnv,
	input: {
		host: string | null;
		port: number | null;
		security: SmtpSecurity;
		username: string | null;
		password?: string | null;
		smtpUrl?: string | null;
	},
): Promise<EffectiveSmtpConfig> {
	const existing = await readRawStoredSmtp(env);
	const sealedPassword = input.password === undefined
		? (existing?.password ?? null)
		: input.password === null
			? null
			: await sealSmtpSecret(env, input.password, SMTP_SECRET_CONTEXT);

	let sealedSmtpUrl: string | null;
	if (input.smtpUrl === undefined) {
		sealedSmtpUrl = existing?.smtpUrl ?? null;
	} else if (input.smtpUrl === null) {
		sealedSmtpUrl = null;
	} else {
		// If the user kept the masked URL returned by GET, preserve the existing stored URL untouched.
		const existingPlainUrl = existing?.smtpUrl
			? await openSmtpSecret(env, existing.smtpUrl, SMTP_URL_SECRET_CONTEXT).catch(() => null)
			: null;
		const existingMasked = existingPlainUrl ? maskSmtpUrl(existingPlainUrl).url : null;
		if (existing?.smtpUrl && existingMasked && input.smtpUrl === existingMasked && existingPlainUrl !== existingMasked) {
			sealedSmtpUrl = existing.smtpUrl;
		} else {
			sealedSmtpUrl = await sealSmtpSecret(env, input.smtpUrl, SMTP_URL_SECRET_CONTEXT);
		}
	}

	const stored: StoredSmtpConfig = {
		host: input.host,
		port: input.port,
		security: input.security,
		username: input.username,
		password: sealedPassword,
		smtpUrl: sealedSmtpUrl,
	};
	const serialized = JSON.stringify(stored);
	await getDb(env)
		.insert(appSettings)
		.values({ id: "default", smtpConfig: serialized, updatedAt: new Date() })
		.onConflictDoUpdate({
			target: appSettings.id,
			set: { smtpConfig: serialized, updatedAt: new Date() },
		});

	return {
		host: stored.host ?? "",
		port: stored.port,
		security: stored.security,
		username: stored.username ?? "",
		password: sealedPassword ? await openSmtpSecret(env, sealedPassword, SMTP_SECRET_CONTEXT) : "",
		smtpUrl: sealedSmtpUrl ? await openSmtpSecret(env, sealedSmtpUrl, SMTP_URL_SECRET_CONTEXT) : "",
	};
}

export async function clearStoredSmtpConfig(env: AppEnv): Promise<void> {
	await getDb(env)
		.insert(appSettings)
		.values({ id: "default", smtpConfig: null, updatedAt: new Date() })
		.onConflictDoUpdate({
			target: appSettings.id,
			set: { smtpConfig: null, updatedAt: new Date() },
		});
}

function setOrDeleteProcessEnv(key: string, value: string | undefined): void {
	if (!processEnv) return;
	if (value !== undefined && value !== "") processEnv[key] = value;
	else delete processEnv[key];
}

/**
 * Applies saved SMTP settings to the running Node environment and live Mailer
 * immediately, without editing `.env.docker` or restarting. Passing null
 * restores the original container environment values.
 */
export function applyRuntimeSmtpConfig(config: EffectiveSmtpConfig | null): void {
	const hasPluginOverride = Boolean(config && (config.host || config.port !== null || config.username || config.password));
	const effective = hasPluginOverride && config
		? {
			SMTP_HOST: config.host || undefined,
			SMTP_PORT: config.port !== null ? String(config.port) : undefined,
			SMTP_SECURITY: config.security,
			SMTP_USER: config.username || undefined,
			SMTP_PASSWORD: config.password || undefined,
		}
		: {
			SMTP_HOST: envDefaults.SMTP_HOST,
			SMTP_PORT: envDefaults.SMTP_PORT,
			SMTP_SECURITY: envDefaults.SMTP_SECURITY,
			SMTP_USER: envDefaults.SMTP_USER,
			SMTP_PASSWORD: envDefaults.SMTP_PASSWORD,
		};

	const effectiveSmtpUrl = (config?.smtpUrl?.trim() || undefined) ?? envDefaults.SMTP_URL;

	const nodeEnv = getNodeEnv();
	if (nodeEnv) {
		nodeEnv.SMTP_HOST = effective.SMTP_HOST;
		nodeEnv.SMTP_PORT = effective.SMTP_PORT;
		nodeEnv.SMTP_SECURITY = effective.SMTP_SECURITY;
		nodeEnv.SMTP_USER = effective.SMTP_USER;
		nodeEnv.SMTP_PASSWORD = effective.SMTP_PASSWORD;

		const mailer = nodeEnv.EMAIL as unknown as { reconfigure?: (cfg: { kind: "smtp"; url: string } | { kind: "none" }) => void } | undefined;
		if (typeof mailer?.reconfigure === "function") {
			mailer.reconfigure(effectiveSmtpUrl ? { kind: "smtp", url: effectiveSmtpUrl } : { kind: "none" });
		}
	}

	setOrDeleteProcessEnv("SMTP_HOST", effective.SMTP_HOST);
	setOrDeleteProcessEnv("SMTP_PORT", effective.SMTP_PORT);
	setOrDeleteProcessEnv("SMTP_SECURITY", effective.SMTP_SECURITY);
	setOrDeleteProcessEnv("SMTP_USER", effective.SMTP_USER);
	setOrDeleteProcessEnv("SMTP_PASSWORD", effective.SMTP_PASSWORD);
	setOrDeleteProcessEnv("SMTP_URL", effectiveSmtpUrl);
}

/** Returns the safe public view for Admin -> SMTP (never exposing passwords). */
export async function getPublicSmtpSettings(env: AppEnv): Promise<PublicSmtpSettings> {
	const raw = await readRawStoredSmtp(env);
	const hasSavedPlugin = Boolean(raw && (raw.host || raw.port !== null || raw.username || raw.password));
	const envHost = envDefaults.SMTP_HOST ?? "";
	const envPort = parseSmtpPort(envDefaults.SMTP_PORT);
	const envSecurity = normalizeSmtpSecurity(envDefaults.SMTP_SECURITY);
	const envUser = envDefaults.SMTP_USER ?? "";
	const envHasPassword = Boolean(envDefaults.SMTP_PASSWORD);
	const envSmtpUrlMasked = maskSmtpUrl(envDefaults.SMTP_URL);

	const source: PublicSmtpSettings["source"] = hasSavedPlugin
		? "saved"
		: (envHost || envUser || envHasPassword ? "env" : "none");

	const host = hasSavedPlugin ? (raw?.host ?? "") : envHost;
	const port = hasSavedPlugin ? (raw?.port ?? null) : envPort;
	const security = hasSavedPlugin ? (raw?.security ?? "starttls") : envSecurity;
	const username = hasSavedPlugin ? (raw?.username ?? "") : envUser;
	const hasPassword = hasSavedPlugin ? Boolean(raw?.password) : envHasPassword;
	const passwordSource: PublicSmtpSettings["passwordSource"] = hasSavedPlugin
		? (raw?.password ? "saved" : "none")
		: (envHasPassword ? "env" : "none");

	let smtpUrlSource: PublicSmtpSettings["smtpUrlSource"] = "none";
	let smtpUrlRaw = "";
	if (raw?.smtpUrl) {
		smtpUrlSource = "saved";
		smtpUrlRaw = await openSmtpSecret(env, raw.smtpUrl, SMTP_URL_SECRET_CONTEXT).catch(() => "");
	} else if (envDefaults.SMTP_URL) {
		smtpUrlSource = "env";
		smtpUrlRaw = envDefaults.SMTP_URL;
	}
	const smtpUrlInfo = maskSmtpUrl(smtpUrlRaw);

	return {
		source,
		configured: Boolean(host.trim()),
		host,
		port,
		security,
		username,
		hasPassword,
		passwordSource,
		encrypted: isSmtpEncryptionAvailable(env),
		smtpUrl: smtpUrlInfo.url,
		hasSmtpUrlPassword: smtpUrlInfo.hasPassword,
		smtpUrlSource,
		envDefaults: {
			host: envHost,
			port: envPort,
			security: envSecurity,
			username: envUser,
			hasPassword: envHasPassword,
			smtpUrl: envSmtpUrlMasked.url,
		},
	};
}

/**
 * Resolves the password to use during a connection test: explicit input wins;
 * blank input falls back to the currently saved (or env) password unless
 * `clearPassword` is true.
 */
export async function resolvePasswordForTest(
	env: AppEnv,
	input: { password?: string | null; clearPassword?: boolean },
): Promise<string | undefined> {
	if (input.clearPassword) return undefined;
	if (typeof input.password === "string" && input.password.length > 0) return input.password;
	const raw = await readRawStoredSmtp(env);
	if (raw && (raw.host || raw.port !== null || raw.username || raw.password)) {
		if (!raw.password) return undefined;
		return openSmtpSecret(env, raw.password, SMTP_SECRET_CONTEXT);
	}
	return envDefaults.SMTP_PASSWORD || (isNodeRuntime(env) ? undefined : env.SMTP_PASSWORD);
}
