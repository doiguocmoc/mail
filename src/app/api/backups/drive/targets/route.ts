import { NextResponse } from "next/server";
import { authorizeBackupAdmin } from "../../admin";
import { listBackupDriveTargets } from "@/lib/backups/drive-targets";

export async function GET(request: Request) {
	const auth = await authorizeBackupAdmin(request);
	if (auth.error) return auth.error;
	try {
		return NextResponse.json({ driveTargets: await listBackupDriveTargets(auth.env) });
	} catch {
		return NextResponse.json({ error: "Could not load Google Drive connections" }, { status: 500 });
	}
}
