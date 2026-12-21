import { NextResponse } from "next/server";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import {
	deleteBackupDriveTarget,
	getBackupDriveTargetById,
	listDomainBackupDriveTargets,
	normalizeDriveSubfolder,
	normalizeDriveTargetName,
	updateBackupDriveTarget,
	verifyDriveTargetFolder,
} from "@/lib/backups/drive-targets";
import { parseDriveFolderId } from "@/lib/backups/google-drive";
import { authorizeDomainBackupActor } from "../../../../admin";

type RouteContext = { params: Promise<{ domainId: string; id: string }> };

export async function PATCH(request: Request, { params }: RouteContext) {
	const { domainId, id } = await params;
	const auth = await authorizeDomainBackupActor(request, domainId);
	if (auth.error) return auth.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const existing = await getBackupDriveTargetById(auth.env, id);
	if (!existing || existing.domainId !== auth.domain.id) {
		return NextResponse.json({ error: "Google Drive connection not found" }, { status: 404 });
	}
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid Google Drive settings" }, { status: 400 });
	const patch: { name?: string; folderId?: string; subfolder?: string | null; enabled?: boolean } = {};
	if (typeof body.name === "string") patch.name = normalizeDriveTargetName(body.name, "Google Drive");
	if (typeof body.folderId === "string") {
		const folderId = parseDriveFolderId(body.folderId);
		try {
			const folder = await verifyDriveTargetFolder(auth.env, id, folderId);
			patch.folderId = folder.id;
		} catch (error) {
			const message = error instanceof Error ? error.message : "Google Drive folder could not be verified";
			const status = message.includes("not found") ? 404 : 400;
			return NextResponse.json({ error: message }, { status });
		}
	}
	if (body.subfolder !== undefined) patch.subfolder = normalizeDriveSubfolder(body.subfolder);
	if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
	const updated = await updateBackupDriveTarget(auth.env, id, patch);
	if (!updated) return NextResponse.json({ error: "Google Drive connection not found" }, { status: 404 });
	return NextResponse.json({ target: updated });
}

export async function DELETE(request: Request, { params }: RouteContext) {
	const { domainId, id } = await params;
	const auth = await authorizeDomainBackupActor(request, domainId);
	if (auth.error) return auth.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const existing = await getBackupDriveTargetById(auth.env, id);
	if (!existing || existing.domainId !== auth.domain.id) {
		return NextResponse.json({ error: "Google Drive connection not found" }, { status: 404 });
	}
	await deleteBackupDriveTarget(auth.env, id);
	return NextResponse.json({ ok: true, driveTargets: await listDomainBackupDriveTargets(auth.env, auth.domain.id) });
}
