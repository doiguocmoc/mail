/** Cloudflare Turnstile is not part of this self-hosted build: no bot-protection challenge runs. */
export async function verifyTurnstileToken(
	_env: Pick<CloudflareEnv, "TURNSTILE_SECRET_KEY">,
	_request: Request,
	_token: unknown,
): Promise<boolean> {
	return true;
}
