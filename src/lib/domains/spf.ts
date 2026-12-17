import type { DnsQueryType } from "@/lib/dns-query";

export type SpfResult = "pass" | "fail" | "softfail" | "neutral" | "none" | "temperror" | "permerror";

export type SpfLookup = (name: string, type: DnsQueryType) => Promise<string[]>;

type SpfState = {
	lookups: number;
	depth: number;
	seen: Set<string>;
};

const MAX_LOOKUPS = 10;

const QUALIFIER_RESULT: Record<string, SpfResult> = { "+": "pass", "-": "fail", "~": "softfail", "?": "neutral" };

function parseIpv4(value: string): number | null {
	const parts = value.split(".");
	if (parts.length !== 4) return null;
	let result = 0;
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part)) return null;
		const octet = Number(part);
		if (octet > 255) return null;
		result = (result << 8) | octet;
	}
	return result >>> 0;
}

function parseIpv6(value: string): bigint | null {
	let text = value.toLowerCase();
	const tail = /(?:^|:)(\d+\.\d+\.\d+\.\d+)$/.exec(text)?.[1];
	if (tail) {
		const ipv4 = parseIpv4(tail);
		if (ipv4 === null) return null;
		text = `${text.slice(0, -tail.length)}${((ipv4 >>> 16) & 0xffff).toString(16)}:${(ipv4 & 0xffff).toString(16)}`;
	}
	const halves = text.split("::");
	if (halves.length > 2) return null;
	const head = halves[0] === "" ? [] : halves[0].split(":");
	const rest = halves.length === 2 ? (halves[1] === "" ? [] : halves[1].split(":")) : [];
	const missing = 8 - head.length - rest.length;
	if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
	if (head.some((group) => !/^[0-9a-f]{1,4}$/.test(group)) || rest.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;
	const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...rest];
	if (groups.length !== 8) return null;
	return groups.reduce((acc, group) => (acc << 16n) | BigInt(parseInt(group, 16)), 0n);
}

function ipv4InPrefix(ip: number, base: number, prefix: number): boolean {
	if (prefix <= 0) return true;
	if (prefix >= 32) return ip === base;
	const mask = (0xffffffff << (32 - prefix)) >>> 0;
	return (ip & mask) === (base & mask);
}

function ipv6InPrefix(ip: bigint, base: bigint, prefix: number): boolean {
	if (prefix <= 0) return true;
	if (prefix >= 128) return ip === base;
	const shift = BigInt(128 - prefix);
	return ip >> shift === base >> shift;
}

type ParsedMechanism = {
	qualifier: keyof typeof QUALIFIER_RESULT;
	name: string;
	arg: string;
};

function parseMechanism(term: string): ParsedMechanism | null {
	const qualifier = "+-~?".includes(term[0]) ? (term[0] as keyof typeof QUALIFIER_RESULT) : "+";
	const rest = "+-~?".includes(term[0]) ? term.slice(1) : term;
	if (!rest) return null;
	const colon = rest.indexOf(":");
	let name: string;
	let arg: string;
	if (colon >= 0) {
		name = rest.slice(0, colon).toLowerCase();
		arg = rest.slice(colon + 1);
	} else {
		const slash = rest.indexOf("/");
		name = (slash >= 0 ? rest.slice(0, slash) : rest).toLowerCase();
		arg = slash >= 0 ? rest.slice(slash) : "";
	}
	// A term such as `redirect=example.com` is a modifier, not a mechanism.
	if (colon < 0 && !arg && name.includes("=")) return null;
	return { qualifier, name, arg };
}

function parseDomainArg(arg: string): { domain: string; ipv4Prefix: number | null; ipv6Prefix: number | null } {
	const slash = arg.indexOf("/");
	if (slash < 0) return { domain: arg, ipv4Prefix: null, ipv6Prefix: null };
	const domain = arg.slice(0, slash);
	const suffix = arg.slice(slash);
	if (suffix.startsWith("//")) {
		const v6Text = suffix.slice(2);
		const ipv6Prefix = /^\d+$/.test(v6Text) ? Number(v6Text) : null;
		return { domain, ipv4Prefix: null, ipv6Prefix };
	}
	const [v4Text, v6Text] = suffix.slice(1).split("//");
	const ipv4Prefix = v4Text && /^\d+$/.test(v4Text) ? Number(v4Text) : null;
	const ipv6Prefix = v6Text && /^\d+$/.test(v6Text) ? Number(v6Text) : null;
	return { domain, ipv4Prefix, ipv6Prefix };
}

function normalizeDomain(domain: string): string {
	return domain.trim().toLowerCase().replace(/\.$/, "");
}

async function lookupSpfRecord(domain: string, state: SpfState, lookup: SpfLookup): Promise<string | "none" | "permerror" | "temperror"> {
	if (++state.lookups > MAX_LOOKUPS) return "permerror";
	let answers: string[];
	try {
		answers = await lookup(domain, "TXT");
	} catch {
		return "temperror";
	}
	const records = answers.filter((value) => /^v=spf1(?:\s|$)/i.test(value.trim()));
	if (records.length === 0) return "none";
	if (records.length > 1) return "permerror";
	return records[0].trim();
}

async function resolveAddresses(
	domain: string,
	ipVersion: 4 | 6,
	state: SpfState,
	lookup: SpfLookup,
	countLookup = true,
): Promise<string[] | "temperror" | "permerror"> {
	if (countLookup && ++state.lookups > MAX_LOOKUPS) return "permerror";
	try {
		return await lookup(domain, ipVersion === 4 ? "A" : "AAAA");
	} catch {
		return "temperror";
	}
}

async function mechanismMatches(
	mechanism: ParsedMechanism,
	currentDomain: string,
	ip: string,
	ipv4: number | null,
	ipv6: bigint | null,
	state: SpfState,
	lookup: SpfLookup,
): Promise<{ matched: boolean; error?: SpfResult }> {
	const { name, arg } = mechanism;
	switch (name) {
		case "all":
			return { matched: true };
		case "ip4": {
			if (ipv4 === null) return { matched: false };
			const [baseText, prefixText] = arg.split("/");
			const base = parseIpv4(baseText ?? "");
			if (base === null) return { matched: false };
			const prefix = prefixText === undefined ? 32 : Number(prefixText);
			if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return { matched: false };
			return { matched: ipv4InPrefix(ipv4, base, prefix) };
		}
		case "ip6": {
			if (ipv6 === null) return { matched: false };
			const [baseText, prefixText] = arg.split("/");
			const base = parseIpv6(baseText ?? "");
			if (base === null) return { matched: false };
			const prefix = prefixText === undefined ? 128 : Number(prefixText);
			if (!Number.isInteger(prefix) || prefix < 0 || prefix > 128) return { matched: false };
			return { matched: ipv6InPrefix(ipv6, base, prefix) };
		}
		case "a": {
			if (arg.includes("%")) return { matched: false };
			const { domain, ipv4Prefix, ipv6Prefix } = parseDomainArg(arg);
			const target = normalizeDomain(domain || currentDomain);
			if (!target) return { matched: false };
			const addresses = await resolveAddresses(target, ipv4 !== null ? 4 : 6, state, lookup);
			if (addresses === "temperror" || addresses === "permerror") return { matched: false, error: addresses };
			if (ipv4 !== null) {
				const effectivePrefix = ipv4Prefix ?? 32;
				if (!Number.isInteger(effectivePrefix) || effectivePrefix < 0 || effectivePrefix > 32) return { matched: false };
				return { matched: addresses.some((address) => { const value = parseIpv4(address); return value !== null && ipv4InPrefix(ipv4, value, effectivePrefix); }) };
			}
			const effectivePrefix = ipv6Prefix ?? 128;
			if (!Number.isInteger(effectivePrefix) || effectivePrefix < 0 || effectivePrefix > 128) return { matched: false };
			return { matched: addresses.some((address) => { const value = parseIpv6(address); return value !== null && ipv6 !== null && ipv6InPrefix(ipv6, value, effectivePrefix); }) };
		}
		case "mx": {
			if (arg.includes("%")) return { matched: false };
			const { domain, ipv4Prefix, ipv6Prefix } = parseDomainArg(arg);
			const target = normalizeDomain(domain || currentDomain);
			if (!target) return { matched: false };
			if (++state.lookups > MAX_LOOKUPS) return { matched: false, error: "permerror" };
			let mxAnswers: string[];
			try {
				mxAnswers = await lookup(target, "MX");
			} catch {
				return { matched: false, error: "temperror" };
			}
			const hosts = mxAnswers
				.map((answer) => normalizeDomain(answer.trim().split(/\s+/).pop() ?? ""))
				.filter(Boolean)
				.slice(0, 10);
			const effectivePrefix = ipv4 !== null ? (ipv4Prefix ?? 32) : (ipv6Prefix ?? 128);
			for (const host of hosts) {
				const addresses = await resolveAddresses(host, ipv4 !== null ? 4 : 6, state, lookup, false);
				if (addresses === "temperror" || addresses === "permerror") return { matched: false, error: addresses };
				if (ipv4 !== null) {
					if (!Number.isInteger(effectivePrefix) || effectivePrefix < 0 || effectivePrefix > 32) return { matched: false };
					if (addresses.some((address) => { const value = parseIpv4(address); return value !== null && ipv4InPrefix(ipv4, value, effectivePrefix); })) return { matched: true };
				} else if (ipv6 !== null) {
					if (!Number.isInteger(effectivePrefix) || effectivePrefix < 0 || effectivePrefix > 128) return { matched: false };
					if (addresses.some((address) => { const value = parseIpv6(address); return value !== null && ipv6InPrefix(ipv6, value, effectivePrefix); })) return { matched: true };
				}
			}
			return { matched: false };
		}
		case "include": {
			const target = normalizeDomain(arg);
			if (!target || target.includes("%")) return { matched: false };
			const result = await evaluateDomain(target, ip, ipv4, ipv6, state, lookup);
			if (result === "pass") return { matched: true };
			if (result === "temperror" || result === "permerror") return { matched: false, error: result };
			return { matched: false };
		}
		default:
			// exists/ptr and unknown mechanisms are not needed to verify this server's own sending IP.
			return { matched: false };
	}
}

async function evaluateRecord(
	record: string,
	currentDomain: string,
	ip: string,
	ipv4: number | null,
	ipv6: bigint | null,
	state: SpfState,
	lookup: SpfLookup,
): Promise<SpfResult> {
	const tokens = record.trim().split(/\s+/);
	if (!/^v=spf1$/i.test(tokens[0] ?? "")) return "none";
	if (state.depth > 10) return "permerror";
	let redirect: string | null = null;
	for (const term of tokens.slice(1)) {
		if (!term) continue;
		const eq = term.indexOf("=");
		if (eq > 0 && !"+-~?".includes(term[0]) && !term.slice(0, eq).includes(":")) {
			const key = term.slice(0, eq).toLowerCase();
			if (key === "redirect") redirect = normalizeDomain(term.slice(eq + 1));
			continue;
		}
		const mechanism = parseMechanism(term);
		if (!mechanism) continue;
		const { matched, error } = await mechanismMatches(mechanism, currentDomain, ip, ipv4, ipv6, state, lookup);
		if (error) return error;
		if (matched) return QUALIFIER_RESULT[mechanism.qualifier];
	}
	if (redirect) return evaluateDomain(redirect, ip, ipv4, ipv6, { lookups: state.lookups, depth: state.depth + 1, seen: state.seen }, lookup);
	return "neutral";
}

async function evaluateDomain(
	domain: string,
	ip: string,
	ipv4: number | null,
	ipv6: bigint | null,
	state: SpfState,
	lookup: SpfLookup,
): Promise<SpfResult> {
	const key = normalizeDomain(domain);
	if (!key || state.seen.has(key)) return "permerror";
	state.seen.add(key);
	try {
		const record = await lookupSpfRecord(key, state, lookup);
		if (record === "none" || record === "permerror" || record === "temperror") return record;
		return await evaluateRecord(record, key, ip, ipv4, ipv6, state, lookup);
	} finally {
		state.seen.delete(key);
	}
}

/**
 * Evaluates the SPF record a domain publishes for one sender IP, following `a`,
 * `mx`, `include` and `redirect` so a record that merely exists (for another
 * mail provider) does not count as authorizing this server. Nested lookups
 * share the RFC 7208 limit of 10.
 */
export async function evaluateSpf(
	domain: string,
	record: string,
	ip: string,
	lookup: SpfLookup,
): Promise<SpfResult> {
	const ipv4 = parseIpv4(ip);
	const ipv6 = ipv4 === null ? parseIpv6(ip) : null;
	if (ipv4 === null && ipv6 === null) return "none";
	return evaluateRecord(record, normalizeDomain(domain), ip, ipv4, ipv6, { lookups: 0, depth: 0, seen: new Set() }, lookup);
}
