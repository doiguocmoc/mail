import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createSecureContext, type SecureContext, type SecureContextOptions } from "node:tls";

export type MailTlsConfig = {
	/** Default certificate/key PEM (used when SNI is absent or unmatched). */
	key: Buffer;
	cert: Buffer;
	/** Dynamic SNI resolver for multi-domain Caddy On-Demand TLS certs. */
	SNICallback?: (servername: string, cb: (err: Error | null, ctx?: SecureContext) => void) => void;
	source: string;
};

type CachedContext = {
	ctx: SecureContext;
	mtimeMs: number;
	checkedAt: number;
};

const RECHECK_MS = 60_000;

function errorCode(error: unknown): string | undefined {
	return error && typeof error === "object" && "code" in error && typeof (error as { code?: unknown }).code === "string"
		? (error as { code: string }).code
		: undefined;
}

function readCertPair(certPath: string, keyPath: string, onError?: (err: unknown) => void): { cert: Buffer; key: Buffer; mtimeMs: number } | null {
	try {
		if (!existsSync(certPath) || !existsSync(keyPath)) return null;
		const certStat = statSync(certPath);
		const keyStat = statSync(keyPath);
		return {
			cert: readFileSync(certPath),
			key: readFileSync(keyPath),
			mtimeMs: Math.max(certStat.mtimeMs, keyStat.mtimeMs),
		};
	} catch (error) {
		onError?.(error);
		return null;
	}
}

/**
 * Search a Caddy certificates directory for `<hostname>.crt` / `<hostname>.key`.
 * Caddy stores On-Demand TLS certs under:
 *   <certsDir>/<issuer-dir>/<hostname>/<hostname>.crt
 *   <certsDir>/<issuer-dir>/<hostname>/<hostname>.key
 */
export function findCaddyCertForHost(certsDir: string, hostname: string): { certPath: string; keyPath: string } | null {
	const target = hostname.trim().toLowerCase().replace(/\.$/, "");
	if (!target || target.includes("/") || target.includes("\\") || target.includes("..")) return null;
	try {
		if (!existsSync(certsDir)) return null;
		const providers = readdirSync(certsDir, { withFileTypes: true });
		for (const provider of providers) {
			if (!provider.isDirectory()) continue;
			const hostDir = join(certsDir, provider.name, target);
			const certPath = join(hostDir, `${target}.crt`);
			const keyPath = join(hostDir, `${target}.key`);
			if (existsSync(certPath) && existsSync(keyPath)) {
				return { certPath, keyPath };
			}
		}
	} catch {
		return null;
	}
	return null;
}

/** Pick any available cert from Caddy's certs dir, preferring `preferredHost`. */
function findDefaultCaddyCert(
	certsDir: string,
	preferredHost?: string,
	onReadError?: (err: unknown) => void,
): { certPath: string; keyPath: string; hostname: string } | null {
	if (preferredHost) {
		const exact = findCaddyCertForHost(certsDir, preferredHost);
		if (exact) return { ...exact, hostname: preferredHost.toLowerCase() };
	}
	try {
		if (!existsSync(certsDir)) return null;
		const providers = readdirSync(certsDir, { withFileTypes: true });
		for (const provider of providers) {
			if (!provider.isDirectory()) continue;
			const providerDir = join(certsDir, provider.name);
			const hosts = readdirSync(providerDir, { withFileTypes: true });
			for (const entry of hosts) {
				if (!entry.isDirectory()) continue;
				const certPath = join(providerDir, entry.name, `${entry.name}.crt`);
				const keyPath = join(providerDir, entry.name, `${entry.name}.key`);
				if (existsSync(certPath) && existsSync(keyPath)) {
					return { certPath, keyPath, hostname: entry.name };
				}
			}
		}
	} catch (error) {
		onReadError?.(error);
		return null;
	}
	return null;
}

/**
 * Load TLS configuration for IMAP (`:993`) and SMTP Submission (`:587` / `:465`).
 *
 * Lookup order:
 *   1. Explicit `MAIL_TLS_CERT` + `MAIL_TLS_KEY` (or `SMTP_TLS_CERT` + `SMTP_TLS_KEY`).
 *   2. Caddy On-Demand TLS certs dir (`CADDY_CERTS_DIR`, default `/data/caddy-certs`
 *      then `/var/lib/caddy/.local/share/caddy/certificates`) with automatic SNI
 *      resolution and live reload on certificate renewal.
 */
export function loadMailTlsConfig(preferredHost?: string, options?: { quiet?: boolean }): MailTlsConfig | null {
	const logWarn = (msg: string) => {
		if (!options?.quiet) console.warn(msg);
	};
	const explicitCert = process.env.MAIL_TLS_CERT?.trim() || process.env.SMTP_TLS_CERT?.trim();
	const explicitKey = process.env.MAIL_TLS_KEY?.trim() || process.env.SMTP_TLS_KEY?.trim();
	if (explicitCert && explicitKey) {
		let readErr: unknown;
		const pair = readCertPair(explicitCert, explicitKey, (err) => {
			readErr = err;
		});
		if (pair) {
			return { key: pair.key, cert: pair.cert, source: `explicit:${explicitCert}` };
		}
		if (errorCode(readErr) === "EACCES") {
			logWarn(`Mail client TLS permission denied reading ${explicitCert} or ${explicitKey}. Ensure UID 1000 (node) can read both files.`);
		} else if (readErr) {
			logWarn(`Mail client TLS failed reading ${explicitCert}: ${readErr instanceof Error ? readErr.message : String(readErr)}`);
		}
	}

	const certsDirs = [
		process.env.CADDY_CERTS_DIR?.trim(),
		"/data/caddy-certs",
		"/var/lib/caddy/.local/share/caddy/certificates",
	].filter((dir): dir is string => !!dir);

	const activeDir = certsDirs.find((dir) => existsSync(dir));
	if (!activeDir) {
		logWarn(`Mail client TLS directory not found (checked: ${certsDirs.join(", ")}). Run scripts/sync-caddy-tls.sh on the host or set MAIL_TLS_CERT/MAIL_TLS_KEY.`);
		return null;
	}

	let scanErr: unknown;
	const fallback = findDefaultCaddyCert(activeDir, preferredHost, (err) => {
		scanErr = err;
	});
	if (!fallback) {
		if (errorCode(scanErr) === "EACCES") {
			logWarn(`Mail client TLS permission denied scanning ${activeDir}. Caddy keys are owned by caddy:caddy (0600); run scripts/sync-caddy-tls.sh to mirror them to /var/lib/lbkmail-tls (UID 1000).`);
		} else if (scanErr) {
			logWarn(`Mail client TLS failed scanning ${activeDir}: ${scanErr instanceof Error ? scanErr.message : String(scanErr)}`);
		} else {
			logWarn(`Mail client TLS directory ${activeDir} contains no certificates yet. Waiting for Caddy to issue SSL...`);
		}
		return null;
	}
	let pairErr: unknown;
	const defaultPair = readCertPair(fallback.certPath, fallback.keyPath, (err) => {
		pairErr = err;
	});
	if (!defaultPair) {
		if (errorCode(pairErr) === "EACCES") {
			logWarn(`Mail client TLS permission denied reading ${fallback.certPath} or ${fallback.keyPath}. Run scripts/sync-caddy-tls.sh so UID 1000 (node) owns /var/lib/lbkmail-tls.`);
		} else if (pairErr) {
			logWarn(`Mail client TLS failed reading ${fallback.certPath}: ${pairErr instanceof Error ? pairErr.message : String(pairErr)}`);
		}
		return null;
	}

	const cache = new Map<string, CachedContext>();
	const defaultCtx = createSecureContext({ key: defaultPair.key, cert: defaultPair.cert });
	cache.set(fallback.hostname, { ctx: defaultCtx, mtimeMs: defaultPair.mtimeMs, checkedAt: Date.now() });

	const SNICallback: MailTlsConfig["SNICallback"] = (servername, cb) => {
		const host = (servername || "").trim().toLowerCase().replace(/\.$/, "");
		if (!host) {
			cb(null, defaultCtx);
			return;
		}
		const now = Date.now();
		const cached = cache.get(host);
		if (cached && now - cached.checkedAt < RECHECK_MS) {
			cb(null, cached.ctx);
			return;
		}
		const found = findCaddyCertForHost(activeDir, host);
		if (!found) {
			cb(null, defaultCtx);
			return;
		}
		try {
			const certStat = statSync(found.certPath);
			const keyStat = statSync(found.keyPath);
			const mtimeMs = Math.max(certStat.mtimeMs, keyStat.mtimeMs);
			if (cached && cached.mtimeMs === mtimeMs) {
				cached.checkedAt = now;
				cb(null, cached.ctx);
				return;
			}
			const pair = readCertPair(found.certPath, found.keyPath);
			if (!pair) {
				cb(null, defaultCtx);
				return;
			}
			const ctx = createSecureContext({ key: pair.key, cert: pair.cert });
			cache.set(host, { ctx, mtimeMs: pair.mtimeMs, checkedAt: now });
			if (cache.size > 500) {
				const firstKey = cache.keys().next().value;
				if (firstKey && firstKey !== fallback.hostname) cache.delete(firstKey);
			}
			cb(null, ctx);
		} catch {
			cb(null, defaultCtx);
		}
	};

	return {
		key: defaultPair.key,
		cert: defaultPair.cert,
		SNICallback,
		source: `caddy:${activeDir} (${fallback.hostname})`,
	};
}

/** Build `tls.SecureContextOptions` compatible with `tls.createServer` and `smtp-server`. */
export function toTlsServerOptions(config: MailTlsConfig): SecureContextOptions & { SNICallback?: MailTlsConfig["SNICallback"] } {
	return {
		key: config.key,
		cert: config.cert,
		minVersion: "TLSv1.2",
		...(config.SNICallback ? { SNICallback: config.SNICallback } : {}),
	};
}
