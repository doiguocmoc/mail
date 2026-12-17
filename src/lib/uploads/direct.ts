import { RequestBodyTooLargeError } from "@/lib/http/errors";
import { activeStorage } from "@/lib/storage/active";
import { presignPutUrl } from "@/lib/storage/b2-bucket";
import { REQUEST_UPLOAD_PREFIX } from "./constants";
import type { UploadTicket } from "./types";

export { MAX_UPLOAD_BYTES } from "./constants";

/** Time the client has to start its PUT. */
const TICKET_SECONDS = 15 * 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The S3-compatible bucket uploads go to: the selected storage, and only when it is B2 or S3. */
function selectedBucket(env: AppEnv) {
	const choice = activeStorage(env);
	return choice.source === "bucket" ? choice.config : null;
}

/** Direct browser-to-storage uploads are not needed on the self-hosted Node runtime. */
export function directUploadsEnabled(_env: AppEnv): boolean {
	return false;
}

export async function createUploadTicket(env: AppEnv, owner: string, size: number): Promise<UploadTicket> {
	const config = selectedBucket(env);
	const key = `${REQUEST_UPLOAD_PREFIX}/${owner}/${crypto.randomUUID()}`;
	if (config) return { key, url: await presignPutUrl(config, key, size, TICKET_SECONDS) };
	throw new Error("Object storage is not configured");
}

/** The bytes of an object `owner` uploaded. A key outside the owner's prefix is treated as missing. */
export async function readUpload(env: AppEnv, key: string, owner: string, maxBytes: number): Promise<ArrayBuffer> {
	const prefix = `${REQUEST_UPLOAD_PREFIX}/${owner}/`;
	const object = key.startsWith(prefix) && UUID.test(key.slice(prefix.length)) ? await env.BUCKET.get(key) : null;
	if (!object) throw new Error("Upload not found");
	if (object.size > maxBytes) throw new RequestBodyTooLargeError("Request body is too large");
	return object.arrayBuffer();
}

/** Self-hosted Node receives request bodies directly, so requests are returned unchanged. */
export async function resolveUploadedRequest(_env: AppEnv, request: Request, _owner: string, _maxBytes: number): Promise<Request> {
	return request;
}
