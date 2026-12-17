interface D1Meta {
	duration: number;
	size_after: number;
	rows_read: number;
	rows_written: number;
	last_row_id: number;
	changed_db: boolean;
	changes: number;
}

interface D1Result<T = Record<string, unknown>> {
	results: T[];
	success: boolean;
	meta: D1Meta;
	error?: string;
}

interface D1ExecResult {
	count: number;
	duration: number;
}

interface D1PreparedStatement {
	bind(...values: unknown[]): D1PreparedStatement;
	first<T = Record<string, unknown>>(colName: string): Promise<T | null>;
	first<T = Record<string, unknown>>(): Promise<T | null>;
	run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
	all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
	raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[]>;
}

interface D1Database {
	prepare(query: string): D1PreparedStatement;
	batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
	exec(query: string): Promise<D1ExecResult>;
	dump(): Promise<ArrayBuffer>;
}

interface R2HTTPMetadata {
	contentType?: string;
	contentLanguage?: string;
	contentDisposition?: string;
	contentEncoding?: string;
	cacheControl?: string;
	cacheExpiry?: Date;
}

interface R2PutOptions {
	httpMetadata?: R2HTTPMetadata | Headers;
	customMetadata?: Record<string, string>;
}

interface R2ListOptions {
	limit?: number;
	prefix?: string;
	cursor?: string;
	delimiter?: string;
	include?: ("httpMetadata" | "customMetadata")[];
}

interface R2Object {
	key: string;
	size: number;
	etag: string;
	httpEtag: string;
	uploaded: Date;
	httpMetadata?: R2HTTPMetadata;
	customMetadata?: Record<string, string>;
}

interface R2GetOptions {
	range?: { offset?: number; length?: number; suffix?: number } | Headers;
}

interface R2UploadedPart {
	partNumber: number;
	etag: string;
}

interface R2MultipartUpload {
	readonly key: string;
	readonly uploadId: string;
	uploadPart(partNumber: number, value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob): Promise<R2UploadedPart>;
	abort(): Promise<void>;
	complete(uploadedParts: R2UploadedPart[]): Promise<R2Object>;
}

interface R2ObjectBody extends R2Object {
	body: ReadableStream<Uint8Array>;
	bodyUsed: boolean;
	arrayBuffer(): Promise<ArrayBuffer>;
	text(): Promise<string>;
	json<T = unknown>(): Promise<T>;
	blob(): Promise<Blob>;
	writeHttpMetadata(headers: Headers): void;
}

interface R2Objects {
	objects: R2Object[];
	truncated: boolean;
	cursor?: string;
	delimitedPrefixes: string[];
}

interface R2Bucket {
	head(key: string): Promise<R2Object | null>;
	get(key: string, options?: R2GetOptions): Promise<R2ObjectBody | null>;
	put(
		key: string,
		value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob | null,
		options?: R2PutOptions,
	): Promise<R2Object>;
	delete(keys: string | string[]): Promise<void>;
	list(options?: R2ListOptions): Promise<R2Objects>;
	createMultipartUpload(key: string, options?: R2PutOptions): Promise<R2MultipartUpload>;
	resumeMultipartUpload(key: string, uploadId: string): R2MultipartUpload;
}

interface Queue<Body = unknown> {
	send(body: Body, options?: { delaySeconds?: number; contentType?: string }): Promise<void>;
	sendBatch(messages: Iterable<{ body: Body; delaySeconds?: number; contentType?: string }>): Promise<void>;
}

interface RateLimit {
	limit(options: { key: string }): Promise<{ success: boolean }>;
}

interface Fetcher {
	fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

interface SendEmail {
	send(message: unknown): Promise<void>;
}

interface RealtimeStub {
	fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

interface RealtimeNamespace {
	getByName(name: string): RealtimeStub;
	idFromName?(name: string): unknown;
	get?(id: unknown): RealtimeStub;
}

interface AppEnv {
	DB: D1Database;
	/** Connection string for an external database (PostgreSQL, MySQL, libSQL, ...); unset uses local SQLite. See docs/databases.md. */
	DATABASE_URL?: string;
	/** Driver override when it cannot be inferred from DATABASE_URL (neon, postgres-js, pglite, planetscale, ...). */
	DATABASE_DRIVER?: string;
	/** Auth token for libSQL / Turso. */
	DATABASE_AUTH_TOKEN?: string;
	EMAIL: SendEmail;
	BUCKET: R2Bucket;
	INBOUND_QUEUE: Queue<import("./src/lib/email/inbound").InboundQueueMessage>;
	AGENT_QUEUE?: Queue<{ kind: "agent.draft"; jobId: string }>;
	AI_MODEL?: string;
	AI_BASE_URL?: string;
	AI_API_KEY?: string;
	/** Encrypts saved MCP tokens (at least 16 characters). Without it they are stored in plain text after a warning. */
	MCP_ENCRYPTION_KEY?: string;
	/** The installation's encryption key (at least 16 characters): saved passwords of outside mail accounts; MCP falls back to it. */
	LBKMAIL_ENCRYPTION_KEY?: string;
	/** Encrypts secret plugin settings (at least 16 characters); falls back to MCP_ENCRYPTION_KEY. */
	PLUGIN_ENCRYPTION_KEY?: string;
	// The outbound queue also carries webhook retries and import job chunks so that scheduled redelivery needs no extra binding.
	OUTBOUND_QUEUE: Queue<
		| import("./src/lib/email/send").OutboundQueueMessage
		| import("./src/lib/email/webhooks").WebhookRetryMessage
		| import("./src/lib/import/jobs-types").ImportJobMessage
		| import("./src/lib/plugins/jobs-types").PluginJobMessage
	>;
	ASSETS: Fetcher;
	REALTIME: RealtimeNamespace;
	LOGIN_RATE_LIMIT?: RateLimit;
	/** Mobile device sign-in (`/api/auth/device`), stricter than the web login. */
	DEVICE_LOGIN_RATE_LIMIT?: RateLimit;
	/** CalDAV/CardDAV requests per app password (600 per minute). */
	DAV_RATE_LIMIT?: RateLimit;
	/** CalDAV/CardDAV writes (PUT, DELETE) per user, 120 per minute. */
	DAV_WRITE_RATE_LIMIT?: RateLimit;
	/** APNs auth key for the mobile push relay (src/lib/push/native.ts). */
	APNS_KEY_ID?: string;
	APNS_TEAM_ID?: string;
	/** The .p8 file contents (PKCS#8 PEM). */
	APNS_PRIVATE_KEY?: string;
	/** Origin of a LBK Mail push relay (lbkmail-relay); lets this server push without APNS_* keys. */
	APNS_RELAY_URL?: string;
	/** Spamhaus Data Query Service key; enables ZEN (sending IP) and DBL (domain) checks in spam analysis. */
	SPAMHAUS_DQS_KEY?: string;
	/** abuse.ch Auth-Key; enables URLhaus malware-host checks for links in incoming mail. */
	ABUSECH_AUTH_KEY?: string;
	/** "off" disables the RDAP domain-age check in spam analysis. */
	SPAM_DOMAIN_AGE_CHECK?: string;
	AGENT_RATE_LIMIT?: RateLimit;
	/**
	 * Backblaze B2 storage. When all four are set, B2 replaces local file storage for raw mail, attachments, Drive,
	 * avatars, branding and backups. B2_ENDPOINT is the S3-compatible host, e.g. s3.us-west-004.backblazeb2.com.
	 */
	B2_KEY_ID?: string;
	B2_APPLICATION_KEY?: string;
	B2_BUCKET?: string;
	B2_ENDPOINT?: string;
	/**
	 * AWS S3 storage, used when B2 is not configured. Credentials fall back to AWS_ACCESS_KEY_ID /
	 * AWS_SECRET_ACCESS_KEY (read from the environment), so an existing SES key can serve both.
	 */
	S3_BUCKET?: string;
	S3_REGION?: string;
	S3_ACCESS_KEY_ID?: string;
	S3_SECRET_ACCESS_KEY?: string;
	GITHUB_UPDATE_TOKEN?: string;
	GITHUB_UPDATE_REF?: string;
	GITHUB_UPDATE_REPO?: string;
	/** Always "node" in the self-hosted runtime. */
	LBKMAIL_RUNTIME?: "node";
	/** Shared secret for inbound webhooks. */
	INBOUND_WEBHOOK_SECRET?: string;
	BACKUP_RECOVERY_SECRET?: string;
	/** "1" refuses inbound relays that do not sign the header map with a timestamp. */
	INBOUND_REQUIRE_SIGNED_HEADERS?: string;
	/** Public origin of this install (https://mail.example.com) when it sits behind a proxy. */
	APP_URL?: string;
	/** Set when a reverse proxy terminates TLS, so x-forwarded-proto is trusted. */
	TRUST_PROXY?: string;
	/** VAPID public key (uncompressed P-256 point, URL-safe base64) for Web Push. */
	VAPID_PUBLIC_KEY?: string;
	/** VAPID private scalar (URL-safe base64). Keep this secret. */
	VAPID_PRIVATE_KEY?: string;
	/** Contact URI for VAPID, e.g. mailto:admin@example.com or https://mail.example.com. */
	VAPID_SUBJECT?: string;
	/** Local SMTP plugin settings. */
	SMTP_HOST?: string;
	SMTP_PORT?: string;
	SMTP_SECURITY?: string;
	SMTP_USER?: string;
	SMTP_PASSWORD?: string;
	SYSTEM_EMAIL_FROM?: string;
	SMTP_SYSTEM_EMAIL_FROM?: string;
	/** Optional third-party email provider env vars. */
	RESEND_API_KEY?: string;
	RESEND_BASE_URL?: string;
	RESEND_CUSTOM_MESSAGE_ID?: string;
	RESEND_OMIT_HEADERS?: string;
	AWS_ACCESS_KEY_ID?: string;
	AWS_SECRET_ACCESS_KEY?: string;
	AWS_REGION?: string;
	AWS_DEFAULT_REGION?: string;
	/** Optional Jitsi Meet settings. */
	JITSI_DOMAIN?: string;
	JITSI_APP_ID?: string;
	JITSI_APP_SECRET?: string;
}
