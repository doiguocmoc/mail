import { NextResponse } from "next/server";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import {
	getDomainBackupSettings,
	parseDomainBackupSettingsInput,
	runDomainBackup,
	updateDomainBackupSettings,
} from "@/lib/backups/domain-service";
import { pruneAllDomainDriveTargets } from "@/lib/backups/drive-targets";
import { authorizeDomainBackupActor } from "../admin";

type RouteContext = { params: Promise<{ domainId: string }> };

export async function PUT(request: Request, { params }: RouteContext) {
	const { domainId } = await params;
	const auth = await authorizeDomainBackupActor(request, domainId);
	if (auth.error) return auth.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const body = await request.json().catch(() => null);
	const input = parseDomainBackupSettingsInput(body);
	if (!input) return NextResponse.json({ error: "Invalid domain backup settings" }, { status: 400 });
	try {
		const previous = await getDomainBackupSettings(auth.env, auth.domain.id);
		const updated = await updateDomainBackupSettings(auth.env, auth.domain.id, input);
		if (input.maxBackups !== null && input.maxBackups !== previous.maxBackups) {
			await pruneAllDomainDriveTargets(auth.env, auth.domain.id, auth.domain.hostname, input.maxBackups);
		}
		return NextResponse.json({ settings: updated });
	} catch {
		return NextResponse.json({ error: "Could not save domain backup settings" }, { status: 500 });
	}
}

export async function POST(request: Request, { params }: RouteContext) {
	const { domainId } = await params;
	const auth = await authorizeDomainBackupActor(request, domainId);
	if (auth.error) return auth.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	try {
		const result = await runDomainBackup(auth.env, auth.domain.id);
		return NextResponse.json(result);
	} catch (error) {
		const message = error instanceof Error ? error.message : "Failed to run domain backup";
		return NextResponse.json({ error: message }, { status: 400 });
	}
}
