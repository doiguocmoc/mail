import { z } from "zod";
import { getEnv } from "@/lib/env";
import { requireSessionUser } from "@/lib/api/auth";
import { isPrimaryAdmin } from "@/lib/auth/admin";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import {
	isValidMailHostname,
	readPostfixBridgeSnapshot,
	requestPostfixSync,
} from "@/lib/postfix-bridge";

const updateSchema = z.object({
	mode: z.enum(["auto", "custom"]),
	mailHostname: z.string().trim().max(253).optional().nullable(),
});

export async function GET(request: Request) {
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return auth.error;
	if (!isPrimaryAdmin(auth.user)) return Response.json({ error: "Forbidden" }, { status: 403 });

	return Response.json(readPostfixBridgeSnapshot(), {
		headers: { "Cache-Control": "no-store" },
	});
}

export async function PUT(request: Request) {
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return auth.error;
	if (!isPrimaryAdmin(auth.user)) return Response.json({ error: "Forbidden" }, { status: 403 });
	if (!hasValidSessionMutationOrigin(request)) return Response.json({ error: "Invalid origin" }, { status: 403 });

	const parsed = updateSchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) {
		return Response.json({ error: "Invalid Postfix configuration payload." }, { status: 400 });
	}

	const { mode, mailHostname } = parsed.data;
	if (mode === "custom" && (!mailHostname || !isValidMailHostname(mailHostname))) {
		return Response.json({ error: "Enter a valid mail hostname (e.g. mail.example.com)." }, { status: 400 });
	}

	const current = readPostfixBridgeSnapshot();
	if (!current.available) {
		return Response.json(
			{
				error: "Postfix sync bridge is not mounted at /data/postfix-bridge. Run setup-postfix.sh and mount /var/lib/mailflare-postfix:/data/postfix-bridge once on the VPS.",
			},
			{ status: 503 },
		);
	}

	try {
		const snapshot = await requestPostfixSync({ mode, mailHostname });
		return Response.json(snapshot, { headers: { "Cache-Control": "no-store" } });
	} catch (error) {
		return Response.json(
			{ error: error instanceof Error ? error.message : "Failed to sync Postfix configuration." },
			{ status: 400 },
		);
	}
}
