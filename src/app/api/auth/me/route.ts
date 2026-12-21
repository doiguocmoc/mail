import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/cookies";
import { getEnv } from "@/lib/env";
import { getDomainPlatform } from "@/lib/domains/platform";
import { listDomainsForActor } from "@/lib/domains/access";
import { hasPrimaryDomain, userHasMailboxes } from "@/lib/user";

export async function GET(request: Request) {
	const env = getEnv();
	const user = await getCurrentUser(env, request);
	if (!user) {
		return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
	}

	// Authentication remains valid when optional mailbox/setup metadata is unavailable.
	const [hasMailboxes, isSetup, hasManagedDomains] = await Promise.all([
		userHasMailboxes(env, user.id),
		hasPrimaryDomain(env),
		user.role === "admin"
			? user.isPrimaryAdmin || user.canManageDomains
				? true
				: listDomainsForActor(env, user).then((list) => list.length > 0)
			: false,
	]).catch((): [boolean, boolean, boolean] => [false, true, false]);
	return NextResponse.json({
		user: {
			id: user.id,
			email: user.email,
			name: user.name,
			timeZone: user.timeZone,
			resetEmail: user.resetEmail,
			forwardingEmail: user.forwardingEmail,
			role: user.role,
			isPrimaryAdmin: user.isPrimaryAdmin,
			canManageMailboxes: user.canManageMailboxes,
			canManageDomains: user.canManageDomains,
			canManageUsers: user.canManageUsers,
			hasManagedDomains,
			calendarEnabled: user.calendarEnabled,
			driveEnabled: user.driveEnabled,
			keyboardShortcutsEnabled: user.keyboardShortcutsEnabled,
			spamProtectionEnabled: user.spamProtectionEnabled,
			spamStrictness: user.spamStrictness,
			showFullRecipientAddresses: user.showFullRecipientAddresses,
			hasAvatar: !!user.avatarKey,
			mfaEnabled: user.totpEnabled,
		},
		runtime: "node",
		managesDns: false,
		platform: getDomainPlatform(env),
		hasMailboxes,
		isSetup,
	});
}
