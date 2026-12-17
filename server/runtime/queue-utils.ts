import { isMissingColumnError, isMissingTableError } from "@/lib/database-errors";
import { deadLetterInboundMail } from "@/lib/email/dead-letter";
import type { InboundQueueMessage } from "@/lib/email/inbound";
import type { WebhookRetryMessage } from "@/lib/email/webhooks";
import type { ImportJobMessage } from "@/lib/import/jobs-types";
import type { PluginJobMessage } from "@/lib/plugins/jobs-types";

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

export const INBOUND_SCHEMA_RETRY_DELAY_SECONDS = 300;
export const INBOUND_MAX_RETRIES = 12;

export function inboundRetryDelaySeconds(attempts: number): number {
	return Math.min(10 * 2 ** Math.max(0, attempts - 1), 3600);
}

export function isFinalInboundAttempt(attempts: number): boolean {
	return attempts > INBOUND_MAX_RETRIES;
}

export function settleFailedInboundMessage(msg: { attempts?: number; retry(options: { delaySeconds: number }): void }, error: unknown): void {
	if (isMissingColumnError(error) || isMissingTableError(error)) msg.retry({ delaySeconds: INBOUND_SCHEMA_RETRY_DELAY_SECONDS });
	else msg.retry({ delaySeconds: inboundRetryDelaySeconds(msg.attempts ?? 1) });
}

export async function settleInboundFailure(
	msg: { attempts: number; body: InboundQueueMessage; ack(): void; retry(options: { delaySeconds: number }): void },
	env: Pick<AppEnv, "BUCKET">,
	error: unknown,
): Promise<void> {
	if (!isFinalInboundAttempt(msg.attempts)) return settleFailedInboundMessage(msg, error);
	try {
		const key = await deadLetterInboundMail(env, msg.body, error);
		if (!key) throw new Error("The original email is missing from storage");
		console.error("Inbound mail dead-lettered", { rawR2Key: msg.body.rawR2Key, deadKey: key, recipient: msg.body.to });
		msg.ack();
	} catch (deadError) {
		console.error("Inbound archive copy failed; retrying dead-letter", { rawR2Key: msg.body.rawR2Key, error: deadError });
		settleFailedInboundMessage(msg, error);
	}
}
