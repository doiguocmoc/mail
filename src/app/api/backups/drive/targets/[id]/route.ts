import { NextResponse } from "next/server";
import { authorizeBackupAdmin } from "../../../admin";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import {
	deleteBackupDriveTarget,
	listBackupDriveTargets,
	normalizeDriveSubfolder,
	normalizeDriveTargetName,
	updateBackupDriveTarget,
} from "@/lib/backups/drive-targets";
import { parseDriveFolderId } from "@/lib/backups/google-drive";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: RouteContext) {
	const auth = await authorizeBackupAdmin(request);
	if (auth.error) return auth.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const { id } = await params;
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid Google Drive settings" }, { status: 400 });
	const patch: { name?: string; folderId?: string; subfolder?: string | null; enabled?: boolean } = {};
	if (typeof body.name === "string") patch.name = normalizeDriveTargetName(body.name, "Google Drive");
	if (typeof body.folderId === "string") patch.folderId = parseDriveFolderId(body.folderId);
	if (body.subfolder !== undefined) patch.subfolder = normalizeDriveSubfolder(body.subfolder);
	if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
	const updated = await updateBackupDriveTarget(auth.env, id, patch);
	if (!updated) return NextResponse.json({ error: "Google Drive connection not found" }, { status: 404 });
	return NextResponse.json({ target: updated });
}

export async function DELETE(request: Request, { params }: RouteContext) {
	const auth = await authorizeBackupAdmin(request);
	if (auth.error) return auth.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const { id } = await params;
	const deleted = await deleteBackupDriveTarget(auth.env, id);
	if (!deleted) return NextResponse.json({ error: "Google Drive connection not found" }, { status: 404 });
	return NextResponse.json({ ok: true, driveTargets: await listBackupDriveTargets(auth.env) });
}
