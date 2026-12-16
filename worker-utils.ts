import { isMissingColumnError, isMissingTableError } from "./src/lib/database-errors";
import { deadLetterInboundMail } from "./src/lib/email/dead-letter";
import type { InboundQueueMessage } from "./src/lib/email/inbound";
import type { WebhookRetryMessage } from "./src/lib/email/webhooks";
import type { ImportJobMessage } from "./src/lib/import/jobs-types";
import type { PluginJobMessage } from "./src/lib/plugins/jobs-types";

export function isInboundQueueMessage(payload: unknown): payload is InboundQueueMessage {
	return (
		typeof payload === "object" &&
		payload !== null &&
		"rawR2Key" in payload &&
		"from" in payload &&
		"to" in payload
	);
}

export function isWebhookRetryMessage(payload: unknown): payload is WebhookRetryMessage {
	return (
		typeof payload === "object" &&
		payload !== null &&
		(payload as { kind?: unknown }).kind === "webhook.retry" &&
		typeof (payload as { deliveryId?: unknown }).deliveryId === "string"
	);
}

export function isImportJobMessage(payload: unknown): payload is ImportJobMessage {
	return (
		typeof payload === "object" &&
		payload !== null &&
		(payload as { kind?: unknown }).kind === "import.run" &&
		typeof (payload as { jobId?: unknown }).jobId === "string"
	);
}

export function isPluginJobMessage(payload: unknown): payload is PluginJobMessage {
	return (
		typeof payload === "object" &&
		payload !== null &&
		(payload as { kind?: unknown }).kind === "plugin.job" &&
		typeof (payload as { pluginId?: unknown }).pluginId === "string" &&
		typeof (payload as { job?: unknown }).job === "string"
	);
}

export interface D1ReadSession {
	env: CloudflareEnv;
	session: D1DatabaseSession;
}

/**
 * This fork runs on local SQLite (or an external database), which has no D1 read replicas or session bookmarks.
 * The Worker entrypoint still calls these two helpers, so they answer with the plain primary database.
 */
export function withD1ReadSession(_env: CloudflareEnv, _request: Request): D1ReadSession | null {
	return null;
}

/** No session bookmark to store when every read goes to the primary database. */
export function withD1BookmarkCookie(_request: Request, response: Response, _session: D1DatabaseSession | null | undefined): Response {
	return response;
}

/** Retries inbound mail waits this long when the schema is behind the code; see docs/deployment.md. */
export const INBOUND_SCHEMA_RETRY_DELAY_SECONDS = 300;

/** Must match `max_retries` on the mailflare-inbound consumer in wrangler.jsonc. */
export const INBOUND_MAX_RETRIES = 12;

/** Backoff for other failures: 10 s doubling to a 1 h cap, so 12 retries span about 4 hours. */
export function inboundRetryDelaySeconds(attempts: number): number {
	return Math.min(10 * 2 ** Math.max(0, attempts - 1), 3600);
}

/** True when the queue will drop the message if this attempt fails too (`attempts` counts from 1). */
export function isFinalInboundAttempt(attempts: number): boolean {
	return attempts > INBOUND_MAX_RETRIES;
}

/**
 * After a failed inbound delivery: a missing column or table means the new code is live but its
 * migration is not applied yet, so retry slowly (the queue's max_retries then spans about an
 * hour, long enough for the 5-minute auto-update cron or an admin). Any other error backs off
 * from 10 s to 1 h; that is safe because inbound processing skips an already-stored
 * `rawR2Key`, so a retry never duplicates mail. The caller moves the raw mail aside on the
 * final attempt (`deadLetterInboundMail`) instead of calling this.
 */
export function settleFailedInboundMessage(msg: { attempts?: number; retry(options: { delaySeconds: number }): void }, error: unknown): void {
	if (isMissingColumnError(error) || isMissingTableError(error)) msg.retry({ delaySeconds: INBOUND_SCHEMA_RETRY_DELAY_SECONDS });
	else msg.retry({ delaySeconds: inboundRetryDelaySeconds(msg.attempts ?? 1) });
}

/**
 * Queue handler step for a failed inbound message. On the final attempt (the queue drops the message after
 * it, and the sweeper deletes unreferenced raw mail) the raw object is copied to `dead/` and the message
 * acked. If the copy fails, Cloudflare sends the job to the configured dead-letter queue.
 */
export async function settleInboundFailure(
	msg: { attempts: number; body: InboundQueueMessage; ack(): void; retry(options: { delaySeconds: number }): void },
	env: Pick<CloudflareEnv, "BUCKET">,
	error: unknown,
): Promise<void> {
	if (!isFinalInboundAttempt(msg.attempts)) return settleFailedInboundMessage(msg, error);
	try {
		const key = await deadLetterInboundMail(env, msg.body, error);
		if (!key) throw new Error("The original email is missing from storage");
		console.error("Inbound mail dead-lettered", { rawR2Key: msg.body.rawR2Key, deadKey: key, recipient: msg.body.to });
		msg.ack();
	} catch (deadError) {
		console.error("Inbound archive copy failed; sending the job to the dead-letter queue", { rawR2Key: msg.body.rawR2Key, error: deadError });
		settleFailedInboundMessage(msg, error);
	}
}
