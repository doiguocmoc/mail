/** Minimal Google OAuth + Google Drive REST client for backup uploads (Node runtime). */

export const GOOGLE_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";
export const GOOGLE_DRIVE_API = "https://www.googleapis.com/drive/v3";
export const GOOGLE_DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";

const MIN_SECRET_LENGTH = 16;

export type GoogleOAuthCredentials = {
	clientId: string;
	clientSecret: string;
	refreshToken: string;
	accessToken?: string;
	accessTokenExpiresAt?: number;
	email?: string | null;
};

export class GoogleDriveError extends Error {
	constructor(
		message: string,
		readonly status = 500,
	) {
		super(message);
		this.name = "GoogleDriveError";
	}
}

function encryptionSecret(env: AppEnv): string | null {
	const key = env.LBKMAIL_ENCRYPTION_KEY || env.MCP_ENCRYPTION_KEY;
	return key && key.length >= MIN_SECRET_LENGTH ? key : null;
}

export function isBackupDriveEncryptionAvailable(env: AppEnv): boolean {
	return encryptionSecret(env) !== null;
}

async function deriveKey(secret: string): Promise<CryptoKey> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
	return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
const fromBase64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));

/** Encrypts a Google-related secret for storage. With no key configured, stores it as plain text. */
export async function sealGoogleText(env: AppEnv, plaintext: string, context: string): Promise<string> {
	const secret = encryptionSecret(env);
	if (!secret) return plaintext;
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const data = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(context) },
		await deriveKey(secret),
		new TextEncoder().encode(plaintext),
	);
	return `enc1.${toBase64(iv)}.${toBase64(new Uint8Array(data))}`;
}

export async function openGoogleText(env: AppEnv, stored: string, context: string): Promise<string> {
	if (!stored.startsWith("enc1.")) return stored;
	const secret = encryptionSecret(env);
	if (!secret) throw new GoogleDriveError("This secret is encrypted, but LBKMAIL_ENCRYPTION_KEY is not set on the server.", 500);
	const [iv, data] = stored.slice("enc1.".length).split(".");
	if (!iv || !data) throw new GoogleDriveError("Unreadable Google secret.", 500);
	try {
		const plain = await crypto.subtle.decrypt(
			{ name: "AES-GCM", iv: fromBase64(iv), additionalData: new TextEncoder().encode(context) },
			await deriveKey(secret),
			fromBase64(data),
		);
		return new TextDecoder().decode(plain);
	} catch {
		throw new GoogleDriveError("The saved Google secret cannot be decrypted. LBKMAIL_ENCRYPTION_KEY may have changed; enter it again.", 500);
	}
}

/** Encrypts credentials for storage. With no key configured, stores plain JSON like other provider settings. */
export async function sealDriveCredentials(env: AppEnv, credentials: GoogleOAuthCredentials, context: string): Promise<string> {
	const json = JSON.stringify(credentials);
	const secret = encryptionSecret(env);
	if (!secret) return json;
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const data = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(context) },
		await deriveKey(secret),
		new TextEncoder().encode(json),
	);
	return `v1.${toBase64(iv)}.${toBase64(new Uint8Array(data))}`;
}

export async function openDriveCredentials(env: AppEnv, stored: string, context: string): Promise<GoogleOAuthCredentials> {
	if (!stored.startsWith("v1.")) {
		return JSON.parse(stored) as GoogleOAuthCredentials;
	}
	const secret = encryptionSecret(env);
	if (!secret) throw new GoogleDriveError("Google Drive credentials are encrypted, but LBKMAIL_ENCRYPTION_KEY is not set on the server.", 500);
	const [version, iv, data] = stored.split(".");
	if (version !== "v1" || !iv || !data) throw new GoogleDriveError("Unreadable Google Drive credentials.", 500);
	try {
		const plain = await crypto.subtle.decrypt(
			{ name: "AES-GCM", iv: fromBase64(iv), additionalData: new TextEncoder().encode(context) },
			await deriveKey(secret),
			fromBase64(data),
		);
		return JSON.parse(new TextDecoder().decode(plain)) as GoogleOAuthCredentials;
	} catch {
		throw new GoogleDriveError("The saved Google Drive credentials cannot be decrypted. LBKMAIL_ENCRYPTION_KEY may have changed; reconnect the Drive.", 500);
	}
}

export function buildGoogleRedirectUri(env: Pick<AppEnv, "APP_URL">, request: Request): string {
	const configured = env.APP_URL?.trim().replace(/\/+$/, "") || process.env.APP_URL?.trim().replace(/\/+$/, "");
	if (configured) return `${configured}/api/backups/drive/oauth/callback`;
	// Mirror the runtime origin handling used by fetch-adapter/trusted helpers.
	const url = new URL(request.url);
	const trustProxy = ["1", "true", "yes"].includes((process.env.TRUST_PROXY ?? "").toLowerCase());
	const forwardedProto = trustProxy ? request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase() : undefined;
	const proto = forwardedProto === "https" || forwardedProto === "http" ? forwardedProto : url.protocol.replace(":", "");
	const host = request.headers.get("host")?.trim() || url.host;
	return `${proto}://${host}/api/backups/drive/oauth/callback`;
}

export function buildGoogleAuthorizeUrl(input: {
	clientId: string;
	redirectUri: string;
	state: string;
	loginHint?: string;
}): string {
	const params = new URLSearchParams({
		client_id: input.clientId,
		redirect_uri: input.redirectUri,
		response_type: "code",
		scope: GOOGLE_DRIVE_SCOPE,
		access_type: "offline",
		prompt: "consent",
		include_granted_scopes: "true",
		state: input.state,
	});
	if (input.loginHint) params.set("login_hint", input.loginHint);
	return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

export async function exchangeGoogleCode(input: {
	clientId: string;
	clientSecret: string;
	code: string;
	redirectUri: string;
}): Promise<GoogleOAuthCredentials> {
	const response = await fetch(GOOGLE_TOKEN_URL, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			code: input.code,
			client_id: input.clientId,
			client_secret: input.clientSecret,
			redirect_uri: input.redirectUri,
			grant_type: "authorization_code",
		}),
	});
	const data = (await response.json().catch(() => ({}))) as {
		access_token?: string;
		refresh_token?: string;
		expires_in?: number;
		error?: string;
		error_description?: string;
	};
	if (!response.ok || !data.access_token || !data.refresh_token) {
		throw new GoogleDriveError(data.error_description || data.error || `Google OAuth failed (${response.status})`, 400);
	}
	let email: string | null = null;
	try {
		const userResponse = await fetch(GOOGLE_USERINFO_URL, { headers: { Authorization: `Bearer ${data.access_token}` } });
		if (userResponse.ok) {
			const user = (await userResponse.json()) as { email?: string };
			email = user.email?.trim().toLowerCase() || null;
		}
	} catch {
		// The email is informational only.
	}
	return {
		clientId: input.clientId,
		clientSecret: input.clientSecret,
		refreshToken: data.refresh_token,
		accessToken: data.access_token,
		accessTokenExpiresAt: Date.now() + Math.max(0, (data.expires_in ?? 3600) - 60) * 1000,
		email,
	};
}

export async function refreshGoogleAccessToken(credentials: GoogleOAuthCredentials): Promise<GoogleOAuthCredentials> {
	const response = await fetch(GOOGLE_TOKEN_URL, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			client_id: credentials.clientId,
			client_secret: credentials.clientSecret,
			refresh_token: credentials.refreshToken,
			grant_type: "refresh_token",
		}),
	});
	const data = (await response.json().catch(() => ({}))) as {
		access_token?: string;
		expires_in?: number;
		error?: string;
		error_description?: string;
	};
	if (!response.ok || !data.access_token) {
		throw new GoogleDriveError(
			data.error === "invalid_grant"
				? "Google Drive authorization expired or was revoked. Reconnect Google Drive in Admin → Backups."
				: data.error_description || data.error || `Google token refresh failed (${response.status})`,
			400,
		);
	}
	return {
		...credentials,
		accessToken: data.access_token,
		accessTokenExpiresAt: Date.now() + Math.max(0, (data.expires_in ?? 3600) - 60) * 1000,
	};
}

async function driveFetch<T>(token: string, url: string, init: RequestInit = {}): Promise<T> {
	const response = await fetch(url, {
		...init,
		headers: {
			Authorization: `Bearer ${token}`,
			...(init.headers ?? {}),
		},
	});
	if (!response.ok) {
		const text = await response.text().catch(() => "");
		let message = text;
		try {
			const parsed = JSON.parse(text) as { error?: { message?: string } };
			message = parsed.error?.message || text;
		} catch {
			// keep raw text
		}
		throw new GoogleDriveError(`Google Drive error (${response.status}): ${message || response.statusText}`, response.status === 401 ? 401 : 400);
	}
	if (response.status === 204) return undefined as T;
	return (await response.json()) as T;
}

export type DriveFile = { id: string; name?: string; mimeType?: string; size?: string; createdTime?: string; modifiedTime?: string; parents?: string[]; appProperties?: Record<string, string> };

function escapeDriveQueryValue(value: string): string {
	return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

export async function listDriveFiles(token: string, folderId: string): Promise<DriveFile[]> {
	const parent = folderId?.trim() || "root";
	const files: DriveFile[] = [];
	let pageToken: string | undefined;
	do {
		const params = new URLSearchParams({
			q: `'${escapeDriveQueryValue(parent)}' in parents and trashed = false`,
			fields: "nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,parents,appProperties)",
			orderBy: "createdTime desc",
			pageSize: "100",
			supportsAllDrives: "true",
			includeItemsFromAllDrives: "true",
		});
		if (pageToken) params.set("pageToken", pageToken);
		const data = await driveFetch<{ files?: DriveFile[]; nextPageToken?: string }>(token, `${GOOGLE_DRIVE_API}/files?${params.toString()}`);
		files.push(...(data.files ?? []));
		pageToken = data.nextPageToken;
	} while (pageToken);
	return files;
}

/** Safe filename slug for a domain hostname (lowercase letters, digits, hyphens and dots). */
export function safeDomainBackupSlug(hostname: string): string {
	return hostname.trim().toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^-+|-+$/g, "") || "domain";
}

/** Whether a Drive file is one of LBK Mail's global database backups (excludes per-domain backups). */
export function isLbkmailBackupFile(file: DriveFile): boolean {
	if (file.appProperties?.backupSource === "lbkmail-domain") return false;
	if (file.appProperties?.backupSource === "lbkmail") return true;
	const name = file.name ?? "";
	if (/^lbkmail-domain-/i.test(name)) return false;
	return /^lbkmail-.*\.json$/i.test(name) && (file.mimeType ?? "").includes("json");
}

/** Whether a Drive file belongs to a specific domain's backup series. */
export function isDomainBackupFile(file: DriveFile, domainId: string, hostname: string): boolean {
	if (file.appProperties?.backupSource === "lbkmail-domain") {
		return file.appProperties.domainId === domainId;
	}
	if (file.appProperties?.backupSource === "lbkmail") return false;
	const name = (file.name ?? "").toLowerCase();
	const prefix = `lbkmail-domain-${safeDomainBackupSlug(hostname)}-`;
	return name.startsWith(prefix) && name.endsWith(".json") && (file.mimeType ?? "").includes("json");
}

/** Ensures a subfolder exists directly under `parentId` and returns its id. */
export async function ensureDriveSubfolder(token: string, parentId: string, name: string): Promise<string> {
	const parent = parentId?.trim() || "root";
	const q = `'${escapeDriveQueryValue(parent)}' in parents and name = '${escapeDriveQueryValue(name)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
	const found = await driveFetch<{ files?: DriveFile[] }>(
		token,
		`${GOOGLE_DRIVE_API}/files?${new URLSearchParams({ q, fields: "files(id,name)", pageSize: "1", supportsAllDrives: "true", includeItemsFromAllDrives: "true" }).toString()}`,
	);
	if (found.files?.[0]?.id) return found.files[0].id;
	const created = await driveFetch<DriveFile>(token, `${GOOGLE_DRIVE_API}/files?fields=id&supportsAllDrives=true`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder", parents: [parent] }),
	});
	return created.id;
}

/** Resolves the folder where backup files are written for this target. */
export async function resolveDriveBackupFolder(token: string, folderId: string, subfolder?: string | null): Promise<string> {
	const base = folderId?.trim() || "root";
	const name = subfolder?.trim();
	if (!name) return base;
	return ensureDriveSubfolder(token, base, name);
}

/** Uploads a file with a resumable session (simple multipart for small files, resumable for larger ones). */
export async function uploadDriveFile(
	token: string,
	folderId: string,
	filename: string,
	content: Uint8Array,
	options: { mimeType?: string; appProperties?: Record<string, string> } = {},
): Promise<DriveFile> {
	const mimeType = options.mimeType ?? "application/json";
	const metadata = {
		name: filename,
		parents: [folderId],
		...(options.appProperties ? { appProperties: options.appProperties } : {}),
	};

	if (content.byteLength <= 4 * 1024 * 1024) {
		const boundary = `lbkmail_${crypto.randomUUID().replace(/-/g, "")}`;
		const encoder = new TextEncoder();
		const head = encoder.encode(
			`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
				`--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
		);
		const tail = encoder.encode(`\r\n--${boundary}--\r\n`);
		const body = new Uint8Array(head.length + content.byteLength + tail.length);
		body.set(head, 0);
		body.set(content, head.length);
		body.set(tail, head.length + content.byteLength);
		const response = await fetch(
			`${GOOGLE_DRIVE_UPLOAD_API}/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,size,createdTime,modifiedTime,parents`,
			{
				method: "POST",
				headers: {
					Authorization: `Bearer ${token}`,
					"Content-Type": `multipart/related; boundary=${boundary}`,
				},
				body: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
			},
		);
		if (!response.ok) {
			const text = await response.text().catch(() => "");
			throw new GoogleDriveError(`Google Drive upload failed (${response.status}): ${text || response.statusText}`, 400);
		}
		return (await response.json()) as DriveFile;
	}

	// Resumable upload: request a session URI then PUT the bytes in chunks.
	const start = await fetch(
		`${GOOGLE_DRIVE_UPLOAD_API}/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,size,createdTime,modifiedTime,parents`,
		{
			method: "POST",
			headers: {
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json; charset=UTF-8",
				"X-Upload-Content-Type": mimeType,
				"X-Upload-Content-Length": String(content.byteLength),
			},
			body: JSON.stringify(metadata),
		},
	);
	if (!start.ok) {
		const text = await start.text().catch(() => "");
		throw new GoogleDriveError(`Google Drive upload session failed (${start.status}): ${text || start.statusText}`, 400);
	}
	const sessionUrl = start.headers.get("location");
	if (!sessionUrl) throw new GoogleDriveError("Google Drive did not return an upload session URL", 500);
	const chunkSize = 8 * 1024 * 1024;
	let response: Response | null = null;
	for (let offset = 0; offset < content.byteLength; offset += chunkSize) {
		const end = Math.min(offset + chunkSize, content.byteLength) - 1;
		const isLastChunk = end + 1 >= content.byteLength;
		const chunk = content.subarray(offset, end + 1);
		const upload = await fetch(sessionUrl, {
			method: "PUT",
			headers: {
				"Content-Type": mimeType,
				"Content-Range": `bytes ${offset}-${end}/${content.byteLength}`,
			},
			body: chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength) as ArrayBuffer,
		});
		// Google Drive responds with HTTP 308 Resume Incomplete for intermediate chunks.
		if (!upload.ok && !(upload.status === 308 && !isLastChunk)) {
			const text = await upload.text().catch(() => "");
			throw new GoogleDriveError(`Google Drive upload failed (${upload.status}): ${text || upload.statusText}`, 400);
		}
		if (isLastChunk) response = upload;
	}
	if (!response) throw new GoogleDriveError("Google Drive upload returned no response", 500);
	return (await response.json()) as DriveFile;
}

export async function deleteDriveFile(token: string, fileId: string): Promise<void> {
	const response = await fetch(`${GOOGLE_DRIVE_API}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`, {
		method: "DELETE",
		headers: { Authorization: `Bearer ${token}` },
	});
	// 404 already gone is fine.
	if (!response.ok && response.status !== 404) {
		const text = await response.text().catch(() => "");
		throw new GoogleDriveError(`Google Drive delete failed (${response.status}): ${text || response.statusText}`, 400);
	}
}

/** Accepts a Drive folder URL or a raw folder id; empty means the account's root folder. */
export function parseDriveFolderId(value: string | null | undefined): string {
	const text = value?.trim() ?? "";
	if (!text) return "root";
	const match = /\/folders\/([a-zA-Z0-9_-]+)/.exec(text);
	if (match) return match[1];
	const openMatch = /[?&]id=([a-zA-Z0-9_-]+)/.exec(text);
	if (openMatch) return openMatch[1];
	if (/^[a-zA-Z0-9_-]{1,200}$/.test(text)) return text;
	return "root";
}

/** Checks that the folder exists and the token can access it. */
export async function testDriveFolderAccess(token: string, folderId: string): Promise<{ id: string; name: string | null }> {
	if (folderId === "root") {
		await driveFetch<{ files?: DriveFile[] }>(token, `${GOOGLE_DRIVE_API}/files?${new URLSearchParams({ q: "'root' in parents and trashed = false", fields: "files(id)", pageSize: "1" }).toString()}`);
		return { id: "root", name: "My Drive" };
	}
	let file: DriveFile & { trashed?: boolean };
	try {
		file = await driveFetch<DriveFile & { trashed?: boolean }>(token, `${GOOGLE_DRIVE_API}/files/${encodeURIComponent(folderId)}?fields=id,name,mimeType,trashed&supportsAllDrives=true`);
	} catch (error) {
		if (error instanceof GoogleDriveError && /not found/i.test(error.message)) {
			throw new GoogleDriveError(
				"That Google Drive folder is not accessible to this app (drive.file scope only accesses folders created by LBK Mail). Leave the folder field empty to use My Drive with a subfolder.",
				400,
			);
		}
		throw error;
	}
	if (file.trashed) throw new GoogleDriveError("That Google Drive folder is in the trash.", 400);
	if (file.mimeType !== "application/vnd.google-apps.folder") {
		throw new GoogleDriveError("That Google Drive ID is not a folder.", 400);
	}
	return { id: file.id, name: file.name ?? null };
}
