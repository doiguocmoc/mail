import { NextResponse } from "next/server";
import { getDomainBackupSummary } from "@/lib/backups/domain-service";
import { buildGoogleRedirectUri, isBackupDriveEncryptionAvailable } from "@/lib/backups/google-drive";
import { authorizeDomainBackupActor, listAccessibleDomainsForBackup } from "./admin";

export async function GET(request: Request) {
	const auth = await authorizeDomainBackupActor(request);
	if (auth.error) return auth.error;
	try {
		const domainList = await listAccessibleDomainsForBackup(auth.env, auth.user);
		const items = await Promise.all(domainList.map((domain) => getDomainBackupSummary(auth.env, domain)));
		return NextResponse.json({
			domains: items,
			redirectUri: buildGoogleRedirectUri(auth.env, request),
			encryptionAvailable: isBackupDriveEncryptionAvailable(auth.env),
		});
	} catch {
		return NextResponse.json({ error: "Could not load domain backups" }, { status: 500 });
	}
}
