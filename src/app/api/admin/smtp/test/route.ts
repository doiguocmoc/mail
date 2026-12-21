import { z } from "zod";
import { requireSessionUser } from "@/lib/api/auth";
import { isPrimaryAdmin } from "@/lib/auth/admin";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getEnv } from "@/lib/env";
import { createMailHost } from "@/lib/mail-connectors/host";
import { findMailConnector } from "@/lib/mail-connectors/registry";
import { DEFAULT_SMTP_PORTS, resolvePasswordForTest, validateSmtpInput } from "@/lib/smtp-settings";

const testSchema = z.object({
	host: z.string().max(253).nullable().optional(),
	port: z.union([z.number().int().min(1).max(65535), z.string().max(10)]).nullable().optional(),
	security: z.enum(["tls", "starttls", "none"]).optional(),
	username: z.string().max(255).nullable().optional(),
	password: z.string().max(1024).nullable().optional(),
	clearPassword: z.boolean().optional(),
});

export async function POST(request: Request) {
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return auth.error;
	if (!isPrimaryAdmin(auth.user)) return Response.json({ error: "Forbidden" }, { status: 403 });
	if (!hasValidSessionMutationOrigin(request)) return Response.json({ error: "Invalid origin" }, { status: 403 });

	const body = await request.json().catch(() => null);
	const parsed = testSchema.safeParse(body);
	if (!parsed.success) {
		return Response.json({ ok: false, error: "Enter valid SMTP server settings." }, { status: 400 });
	}
	const checked = validateSmtpInput(parsed.data);
	if (!checked.ok) {
		return Response.json({ ok: false, error: checked.error }, { status: 400 });
	}
	if (!checked.value.host) {
		return Response.json({ ok: false, error: "SMTP host is required." }, { status: 400 });
	}

	const connector = findMailConnector("smtp");
	if (!connector?.queries.check) {
		return Response.json({ ok: false, error: "The SMTP plugin is not available in this build." }, { status: 404 });
	}

	let password: string | undefined;
	try {
		password = await resolvePasswordForTest(env, {
			password: parsed.data.password,
			clearPassword: parsed.data.clearPassword,
		});
	} catch (error) {
		return Response.json({ ok: false, error: error instanceof Error ? error.message : "Could not read saved SMTP password." }, { status: 400 });
	}

	const port = checked.value.port ?? DEFAULT_SMTP_PORTS[checked.value.security];
	const testEnv = {
		...env,
		SMTP_HOST: checked.value.host,
		SMTP_PORT: String(port),
		SMTP_SECURITY: checked.value.security,
		SMTP_USER: checked.value.username ?? undefined,
		SMTP_PASSWORD: password,
	} as AppEnv;

	const result = (await connector.queries.check(createMailHost(testEnv, connector))) as { ok: true } | { ok: false; error: string };
	return Response.json(result, {
		status: result.ok ? 200 : 400,
		headers: { "Cache-Control": "no-store" },
	});
}
