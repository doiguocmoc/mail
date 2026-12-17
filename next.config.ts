import type { NextConfig } from "next";
import { getGuestCallHeaders, getSecurityHeaders, GUEST_CALL_PREFIX } from "./src/lib/security/headers";

// This file ships in the Docker image next to headers.ts only, so it must not import anything else.

const nextConfig: NextConfig = {
	distDir: ".next-node",
	turbopack: {
		root: import.meta.dirname,
	},
	allowedDevOrigins: ["mail.dev"],
	// Page payloads hold no mail (pages fetch their own data), so one already fetched is reused and a click does not
	// wait for the server again.
	experimental: { serverActions: { bodySizeLimit: "100mb" }, staleTimes: { dynamic: 300, static: 300 } },
	typescript: {
		// !! WARN !!
		// Dangerously allow production builds to successfully complete
		// even if your project has type errors.
		ignoreBuildErrors: true,
	},
	// Native and server-only packages used by the self-hosted runtime; never bundle them.
	serverExternalPackages: ["better-sqlite3", "nodemailer", "smtp-server", "ws"],
	async headers() {
		return [
			{
				// Every path but the guest pages of calls (/calls/<id>).
				source: `/:path((?!${GUEST_CALL_PREFIX.slice(1)}/).*)`,
				headers: getSecurityHeaders([]),
			},
			{ source: `${GUEST_CALL_PREFIX}/:id`, headers: getGuestCallHeaders() },
		];
	},
};

// `*.dev.tsx` files are routes only outside production builds (the design system gallery). In production the
// extension is not registered, so `page.dev.tsx` is not a page and never enters the bundle.
export default function config(phase: string): NextConfig {
	if (phase !== "phase-development-server") return nextConfig;
	return { ...nextConfig, pageExtensions: ["dev.tsx", "tsx", "ts", "jsx", "js"] };
}
