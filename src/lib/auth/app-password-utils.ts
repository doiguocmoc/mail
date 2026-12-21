import { parseScopes } from "@/lib/api-keys";

/** App passwords scoped to mail client access (`imap` / `submission`). */
export function isListedAsAppPassword(key: { kind: string; scopes: string }): boolean {
	if (key.kind !== "app") return false;
	const scopes = parseScopes(key.scopes);
	return scopes.some((scope) => scope === "imap" || scope === "submission");
}
