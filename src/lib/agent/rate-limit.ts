export async function allowAgentRequest(env: AppEnv, key: string) {
	if (!env.AGENT_RATE_LIMIT) return true;
	try { return (await env.AGENT_RATE_LIMIT.limit({ key })).success; }
	catch { return false; }
}
