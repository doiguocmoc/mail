import { z } from "zod";
import { requireSessionUser } from "@/lib/api/auth";
import { isPrimaryAdmin } from "@/lib/auth/admin";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { isMissingColumnError } from "@/lib/database-errors";
import { getEnv } from "@/lib/env";
import { isNodeRuntime } from "@/lib/runtime";
import {
	applyRuntimeSmtpConfig,
	clearStoredSmtpConfig,
	getPublicSmtpSettings,
	saveStoredSmtpConfig,
	validateSmtpInput,
} from "@/lib/smtp-settings";

const updateSchema = z.object({
	host: z.string().max(253).nullable().optional(),
	port: z.union([z.number().int().min(1).max(65535), z.string().max(10)]).nullable().optional(),
	security: z.enum(["tls", "starttls", "none"]).optional(),
	username: z.string().max(255).nullable().optional(),
	password: z.string().max(1024).nullable().optional(),
	clearPassword: z.boolean().optional(),
	smtpUrl: z.string().max(512).nullable().optional(),
});

async function authorize(request: Request, mutation: boolean) {
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return { env, error: auth.error } as const;
	if (!isPrimaryAdmin(auth.user)) return { env, error: Response.json({ error: "Forbidden" }, { status: 403 }) } as const;
	if (mutation && !hasValidSessionMutationOrigin(request)) return { env, error: Response.json({ error: "Invalid origin" }, { status: 403 }) } as const;
	return { env, error: null } as const;
}

export async function GET(request: Request) {
	const access = await authorize(request, false);
	if (access.error) return access.error;
	return Response.json(await getPublicSmtpSettings(access.env), { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request) {
	const access = await authorize(request, true);
	if (access.error) return access.error;
	const body = await request.json().catch(() => null);
	const parsed = updateSchema.safeParse(body);
	if (!parsed.success) {
		return Response.json({ error: "Enter valid SMTP server settings." }, { status: 400 });
	}
	const checked = validateSmtpInput(parsed.data);
	if (!checked.ok) {
		return Response.json({ error: checked.error }, { status: 400 });
	}
	try {
		const saved = await saveStoredSmtpConfig(access.env, checked.value);
		if (isNodeRuntime(access.env)) applyRuntimeSmtpConfig(saved);
	} catch (error) {
		if (isMissingColumnError(error)) {
			return Response.json({ error: "Apply pending database migrations first." }, { status: 500 });
		}
		throw error;
	}
	return Response.json(await getPublicSmtpSettings(access.env), { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(request: Request) {
	const access = await authorize(request, true);
	if (access.error) return access.error;
	try {
		await clearStoredSmtpConfig(access.env);
		if (isNodeRuntime(access.env)) applyRuntimeSmtpConfig(null);
	} catch (error) {
		if (isMissingColumnError(error)) {
			return Response.json({ error: "Apply pending database migrations first." }, { status: 500 });
		}
		throw error;
	}
	return Response.json(await getPublicSmtpSettings(access.env), { headers: { "Cache-Control": "no-store" } });
}
