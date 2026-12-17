// Shared brand replacement for downloaded plugins and their manifests.
// Display text becomes "LBK Mail"; identifiers and env names become lbkmail/LBKMAIL.
// External upstream URLs and license notices are left alone.
export const REBRAND_PROTECT = [
	"coworkinc/mailflare",
	"hieunc229/mailflare",
	"ios-relay.mailflare.co",
	"paymug.co/buy/mailflare-",
];

const REBRAND_PAIRS = [
	["@mailflare/plugin-sdk/host/lib/cloudflare", "@lbkmail/plugin-sdk/host/lib/env"],
	["@lbkmail/plugin-sdk/host/lib/env", "@lbkmail/plugin-sdk/host/lib/env"],
	["AppEnv", "AppEnv"],
	["X-Mailflare-", "X-LBKMAIL-"],
	["MailflareClient", "LbkmailClient"],
	["registerMailflareServiceWorker", "registerLbkmailServiceWorker"],
	["createMailflareMcpHandler", "createLbkmailMcpHandler"],
	["Mailflare-Remote-Images", "LBKMAIL-Remote-Images"],
	["Mailflare", "LBK Mail"],
	["mailflare", "lbkmail"],
	["MAILFLARE", "LBKMAIL"],
];

export function rebrandText(text) {
	const saved = [];
	let out = text;
	for (const token of REBRAND_PROTECT) {
		if (!out.includes(token)) continue;
		const key = `\u0000REBRAND${saved.length}\u0000`;
		saved.push([key, token]);
		out = out.split(token).join(key);
	}
	for (const [from, to] of REBRAND_PAIRS) out = out.split(from).join(to);
	for (const [key, token] of saved) out = out.split(key).join(token);
	return out;
}
