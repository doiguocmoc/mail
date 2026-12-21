import { NextResponse } from "next/server";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getBackupDriveTargetById, testBackupDriveTarget } from "@/lib/backups/drive-targets";
import { authorizeDomainBackupActor } from "../../../../../admin";

type RouteContext = { params: Promise<{ domainId: string; id: string }> };

export async function POST(request: Request, { params }: RouteContext) {
	const { domainId, id } = await params;
	const auth = await authorizeDomainBackupActor(request, domainId);
	if (auth.error) return auth.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const existing = await getBackupDriveTargetById(auth.env, id);
	if (!existing || existing.domainId !== auth.domain.id) {
		return NextResponse.json({ error: "Google Drive connection not found" }, { status: 404 });
	}
	try {
		const result = await testBackupDriveTarget(auth.env, id);
		return NextResponse.json(result);
	} catch (error) {
		const message = error instanceof Error ? error.message : "Google Drive connection failed";
		return NextResponse.json({ error: message }, { status: 400 });
	}
}
