import fs from "node:fs";
import path from "node:path";

export type PostfixSyncMode = "auto" | "custom";

export type PostfixDesiredConfig = {
	mode: PostfixSyncMode;
	mailHostname: string | null;
	requestedAt: string;
};

export type PostfixBridgeStatus = {
	ok: boolean;
	error: string | null;
	mode: PostfixSyncMode;
	myhostname: string;
	mydomain: string;
	publicIp: string;
	ptr: string;
	aRecord: string;
	fcrdnsOk: boolean;
	spamhausZen: string;
	spamhausPbl: string;
	spamhausListed: boolean;
	outbound25Open: boolean;
	appliedRequestAt: string;
	updatedAt: string;
};

export type PostfixBridgeSnapshot = {
	available: boolean;
	bridgeDir: string;
	desired: PostfixDesiredConfig | null;
	status: PostfixBridgeStatus | null;
};

const FQDN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const IGNORED_HOSTNAMES = new Set(["mail.local.test", "static.vnpt.vn", "localhost", "localhost.localdomain"]);
const IGNORED_HOSTNAME_SUFFIXES = [
	".vultrusercontent.com",
	".linodeusercontent.com",
	".googleusercontent.com",
	".compute.amazonaws.com",
	".clients.your-server.de",
	".contaboserver.net",
	".static.vnpt.vn",
];

export function isIgnoredMailHostname(value: string): boolean {
	const normalized = normalizeMailHostname(value);
	return IGNORED_HOSTNAMES.has(normalized) || IGNORED_HOSTNAME_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

export function getPostfixBridgeDir(): string {
	return process.env.POSTFIX_BRIDGE_DIR?.trim() || path.join(process.env.DATA_DIR?.trim() || "/data", "postfix-bridge");
}

export function normalizeMailHostname(value: string): string {
	return value.trim().toLowerCase().replace(/\.+$/, "");
}

export function isValidMailHostname(value: string): boolean {
	const normalized = normalizeMailHostname(value);
	return normalized.length > 0 && normalized.length <= 253 && FQDN_RE.test(normalized);
}

function readJsonFile<T>(filePath: string): T | null {
	try {
		const raw = fs.readFileSync(filePath, "utf8");
		return JSON.parse(raw) as T;
	} catch {
		return null;
	}
}

function isBridgeAvailable(dir: string): boolean {
	try {
		fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK);
		return fs.statSync(dir).isDirectory();
	} catch {
		return false;
	}
}

/**
 * Returns the mail hostname configured through the Postfix bridge (if valid),
 * or null when the bridge is not mounted or only has a placeholder hostname.
 */
export function getStoredMailHostname(): string | null {
	const dir = getPostfixBridgeDir();
	const desired = readJsonFile<PostfixDesiredConfig>(path.join(dir, "desired.json"));
	if (desired?.mode === "custom" && desired.mailHostname && isValidMailHostname(desired.mailHostname)) {
		return normalizeMailHostname(desired.mailHostname);
	}
	const status = readJsonFile<PostfixBridgeStatus>(path.join(dir, "status.json"));
	if (status?.myhostname && isValidMailHostname(status.myhostname)) {
		const normalized = normalizeMailHostname(status.myhostname);
		if (!isIgnoredMailHostname(normalized)) return normalized;
	}
	return null;
}

export function readPostfixBridgeSnapshot(): PostfixBridgeSnapshot {
	const bridgeDir = getPostfixBridgeDir();
	const available = isBridgeAvailable(bridgeDir);
	if (!available) {
		return { available: false, bridgeDir, desired: null, status: null };
	}
	const desired = readJsonFile<PostfixDesiredConfig>(path.join(bridgeDir, "desired.json"));
	const status = readJsonFile<PostfixBridgeStatus>(path.join(bridgeDir, "status.json"));
	return { available: true, bridgeDir, desired, status };
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Writes `desired.json` atomically so the host systemd path unit applies the
 * Postfix configuration, then polls `status.json` briefly for the result.
 */
export async function requestPostfixSync(input: {
	mode: PostfixSyncMode;
	mailHostname?: string | null;
}): Promise<PostfixBridgeSnapshot> {
	const bridgeDir = getPostfixBridgeDir();
	if (!isBridgeAvailable(bridgeDir)) {
		return { available: false, bridgeDir, desired: null, status: null };
	}

	let normalizedHost: string | null = null;
	if (input.mode === "custom") {
		const candidate = input.mailHostname ? normalizeMailHostname(input.mailHostname) : "";
		if (!isValidMailHostname(candidate)) {
			throw new Error("Enter a valid mail hostname (e.g. mail.example.com).");
		}
		normalizedHost = candidate;
	}

	const requestedAt = new Date().toISOString();
	const desired: PostfixDesiredConfig = {
		mode: input.mode,
		mailHostname: normalizedHost,
		requestedAt,
	};

	const desiredPath = path.join(bridgeDir, "desired.json");
	const tmpPath = path.join(bridgeDir, `.desired.json.tmp.${process.pid}.${Date.now()}`);
	fs.writeFileSync(tmpPath, `${JSON.stringify(desired, null, 2)}\n`, { encoding: "utf8", mode: 0o644 });
	fs.renameSync(tmpPath, desiredPath);

	for (let i = 0; i < 16; i++) {
		await sleep(250);
		const status = readJsonFile<PostfixBridgeStatus>(path.join(bridgeDir, "status.json"));
		if (status?.appliedRequestAt === requestedAt) {
			return { available: true, bridgeDir, desired, status };
		}
	}

	return readPostfixBridgeSnapshot();
}
