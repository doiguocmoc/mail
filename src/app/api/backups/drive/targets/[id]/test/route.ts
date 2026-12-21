import { NextResponse } from "next/server";
import { authorizeBackupAdmin } from "../../../../admin";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getBackupDriveTargetById, testBackupDriveTarget } from "@/lib/backups/drive-targets";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const auth = await authorizeBackupAdmin(request);
	if (auth.error) return auth.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const { id } = await params;
	const existing = await getBackupDriveTargetById(auth.env, id);
	if (!existing || existing.domainId !== null) return NextResponse.json({ error: "Google Drive connection not found" }, { status: 404 });
	try {
		const result = await testBackupDriveTarget(auth.env, id);
		return NextResponse.json(result);
	} catch (error) {
		const message = error instanceof Error ? error.message : "Google Drive connection failed";
		return NextResponse.json({ error: message }, { status: 400 });
	}
}
