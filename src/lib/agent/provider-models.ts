import type { AgentModelRates, AgentProviderPreset } from "./provider-types";
import { getAgentProviderConfig, resolveAgentBaseUrl } from "./provider";
import { assertPublicAgentEndpoint, isOperatorAgentEndpoint } from "@/lib/agent/endpoint-guard";
import { publicFetch } from "@/lib/security/public-fetch";

function perMillion(value: unknown, perToken: boolean): number | null {
	const price = typeof value === "string" ? Number(value) : value;
	if (typeof price !== "number" || !Number.isFinite(price) || price < 0) return null;
	return Number((perToken ? price * 1_000_000 : price).toPrecision(10));
}

// OpenRouter publishes pricing.prompt / pricing.completion as USD per token (strings). Other providers omit pricing.
function openRouterRates(pricing: unknown): AgentModelRates | undefined {
	if (!pricing || typeof pricing !== "object") return undefined;
	const input = perMillion((pricing as { prompt?: unknown }).prompt, true);
	const output = perMillion((pricing as { completion?: unknown }).completion, true);
	return input === null || output === null ? undefined : { input, output };
}

export async function listCompatibleAgentModels(env: AppEnv, input: { preset: AgentProviderPreset; baseUrl: string; apiKey?: string }) {
	const baseUrl = resolveAgentBaseUrl(input.preset, input.baseUrl);
	const saved = await getAgentProviderConfig(env);
	const key = input.apiKey?.trim() || (saved.provider === "compatible" && saved.preset === input.preset && saved.baseUrl === baseUrl ? saved.apiKey : "");
	if (!key) throw new Error("Enter an API key to load models");
	// Anthropic's model list is its native API: it needs a version header and pages at 20 by default.
	const anthropic = new URL(baseUrl).hostname === "api.anthropic.com";
	const headers: Record<string, string> = { Authorization: `Bearer ${key}`, Accept: "application/json" };
	if (anthropic) headers["anthropic-version"] = "2023-06-01";
	const guarded = input.preset === "custom" && !isOperatorAgentEndpoint(env, baseUrl);
	if (guarded) await assertPublicAgentEndpoint(baseUrl);
	const response = await (guarded ? publicFetch : fetch)(`${baseUrl}/models${anthropic ? "?limit=1000" : ""}`, { headers, signal: AbortSignal.timeout(10_000), redirect: "manual" });
	if (!response.ok) throw new Error(`Model list request failed (${response.status})`);
	const json = await response.json() as { data?: { id?: unknown; name?: unknown; display_name?: unknown; pricing?: unknown }[] };
	const models = (json.data ?? []).filter((item) => typeof item.id === "string" && item.id.length <= 200).map((item) => ({ id: item.id as string, name: typeof item.name === "string" ? item.name : typeof item.display_name === "string" ? item.display_name : item.id as string, rates: input.preset === "openrouter" ? openRouterRates(item.pricing) : undefined })).slice(0, 2_000).sort((a, b) => a.name.localeCompare(b.name));
	if (!models.length) throw new Error("Provider returned no models");
	return { models, source: "catalog" as const };
}
