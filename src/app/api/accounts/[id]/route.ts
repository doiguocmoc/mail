import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { domains, users } from "@/db/schema";
import { updateManagedAccountSchema } from "@/lib/validators";
import { requireTeamAdmin } from "../utils";
import { getAccountSeatError } from "@/lib/licenses/seats";
import { getLicenseEntitlements } from "@/lib/licenses/service";
import { canManageUserAccount, canManageUsers, isPrimaryAdmin } from "@/lib/auth/admin";
import { accountInAdminScope } from "@/lib/domains/access";
import type { AccountRouteParams } from "./types";
import { AccountSecurityChangedError, PasskeyOnlyPasswordError, selectAccountById, updateAccountCredentials } from "./utils";
import { deleteUserSessions, getSessionTokenFromRequestHeaders } from "@/lib/auth/session";
import { hasPasswordHash } from "@/lib/auth/password";
import { bumpSecurityVersion, consumeStepUpGrant } from "@/lib/auth/webauthn/grants";
import { createAuditLog } from "@/lib/mailboxes/audit";
import { authError } from "@/lib/http/auth-error";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";

export async function GET(request: Request, { params }: AccountRouteParams) {
	const access = await requireTeamAdmin(request);
	if (access.error) return access.error;
	const { id } = await params;
	const db = getDb(access.env);
	const account = await selectAccountById(db, id);
	if (!account) {
		return NextResponse.json({ error: "Account not found" }, { status: 404 });
	}
	const actor = access.user!;
	if (!isPrimaryAdmin(actor) && !(await accountInAdminScope(access.env, actor, account))) {
		return NextResponse.json({ error: "Account not found" }, { status: 404 });
	}
	const managedDomains = account.role === "admin"
		? (await db.select({ id: domains.id }).from(domains).where(eq(domains.adminUserId, account.id))).map((row) => row.id)
		: [];
	return NextResponse.json({
		account: {
			id: account.id,
			email: account.email,
			name: account.name,
			role: account.role,
			isPrimaryAdmin: account.isPrimaryAdmin,
			disabled: account.disabled,
			canManageMailboxes: account.canManageMailboxes,
			canManageDomains: account.canManageDomains,
			canManageUsers: account.canManageUsers,
			calendarEnabled: account.calendarEnabled,
			driveEnabled: account.driveEnabled,
			...(canManageUsers(actor) ? { forwardingEmail: account.forwardingEmail } : {}),
			canForwardEmail: (await getLicenseEntitlements(access.env)).canForwardEmail,
			hasAvatar: !!account.avatarKey,
			passwordSet: hasPasswordHash(account.passwordHash),
			editable: canManageUserAccount(actor, account),
			canChangeRole: isPrimaryAdmin(actor),
			canTransferPrimary: isPrimaryAdmin(actor) && !account.isPrimaryAdmin && !account.disabled,
			managedDomains,
		},
	});
}

export async function PATCH(request: Request, { params }: AccountRouteParams) {
	const access = await requireTeamAdmin(request);
	if (access.error) return access.error;
	if (!hasValidSessionMutationOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
	const { id } = await params;
	const db = getDb(access.env);
	const account = await selectAccountById(db, id);
	if (!account) {
		return NextResponse.json({ error: "Account not found" }, { status: 404 });
	}
	if (account.deletedAt) {
		return NextResponse.json({ error: "This account is deleted. Restore it first" }, { status: 409 });
	}
	const actor = access.user!;
	const actorIsPrimary = isPrimaryAdmin(actor);
	if (!actorIsPrimary && !(await accountInAdminScope(access.env, actor, account))) {
		return NextResponse.json({ error: "Account not found" }, { status: 404 });
	}
	if (!actorIsPrimary && !canManageUsers(actor)) {
		return NextResponse.json({ error: "You do not have permission to manage users" }, { status: 403 });
	}
	// Admins without the primary role can only manage plain user accounts.
	if (!canManageUserAccount(actor, account)) {
		return NextResponse.json({ error: "Only the primary admin can manage admin accounts" }, { status: 403 });
	}
	const parsed = updateManagedAccountSchema.safeParse(await request.json());
	if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
	if (!actorIsPrimary && parsed.data.role !== account.role) {
		return NextResponse.json({ error: "Only the primary admin can change roles" }, { status: 403 });
	}
	const canForwardEmail = (await getLicenseEntitlements(access.env)).canForwardEmail;
	if (!canForwardEmail && parsed.data.forwardingEmail && parsed.data.forwardingEmail !== account.forwardingEmail) {
		return NextResponse.json({ error: "A Pro or Team license is required for email forwarding" }, { status: 403 });
	}
	// A forwarding address receives a copy of the account's mail: changing it needs fresh proof from the
	// administrator, bound to this account, like a password reset (one proof covers one change).
	const forwardingChanged = parsed.data.forwardingEmail !== undefined && parsed.data.forwardingEmail !== account.forwardingEmail;
	if (forwardingChanged && parsed.data.password) {
		return NextResponse.json({ error: "Change the password and the forwarding address separately" }, { status: 400 });
	}
	if (forwardingChanged) {
		const sessionToken = getSessionTokenFromRequestHeaders(request);
		if (!parsed.data.stepUpToken || !sessionToken || !(await consumeStepUpGrant(access.env, {
			token: parsed.data.stepUpToken,
			userId: actor.id,
			sessionToken,
			action: "admin.forwarding_email",
			targetUserId: id,
		}))) {
			return authError("verification_failed", 401);
		}
	}
	if (account.disabled && !parsed.data.disabled) {
		const seatError = await getAccountSeatError(access.env);
		if (seatError) return NextResponse.json({ error: seatError }, { status: 403 });
	}
	// A passkey-only account must be recovered through a passkey enrolment link,
	// not by silently giving it a password that bypasses its recovery policy.
	if (parsed.data.password && !hasPasswordHash(account.passwordHash)) {
		return authError("passkey_only_password", 409);
	}
	if (parsed.data.password) {
		const sessionToken = getSessionTokenFromRequestHeaders(request);
		if (!parsed.data.stepUpToken || !sessionToken || !(await consumeStepUpGrant(access.env, {
			token: parsed.data.stepUpToken,
			userId: actor.id,
			sessionToken,
			action: "admin.password_reset",
			targetUserId: id,
		}))) {
			return authError("verification_required", 401);
		}
	}
	try {
		await updateAccountCredentials(db, id, { name: parsed.data.name, password: parsed.data.password ?? null });
	} catch (error) {
		if (error instanceof PasskeyOnlyPasswordError) {
			return authError("passkey_only_password", 409);
		}
		if (error instanceof AccountSecurityChangedError) {
			return authError("action_conflict", 409);
		}
		throw error;
	}
	// A password set by an admin is a reset: whoever held the old one is signed out.
	if (parsed.data.password) {
		await deleteUserSessions(access.env, id);
		await createAuditLog(access.env, {
			actorUserId: actor.id,
			targetUserId: id,
			action: "auth.admin_password_reset",
			metadata: { ipAddress: request.headers.get("cf-connecting-ip") ?? "unknown" },
		});
	}
	// The primary admin always stays an enabled admin; only a transfer can move the role.
	const role = account.isPrimaryAdmin ? "admin" : actorIsPrimary ? parsed.data.role : account.role;
	const disabled = account.isPrimaryAdmin ? false : parsed.data.disabled;
	let nextCanManageDomains = parsed.data.canManageDomains;
	let nextCanManageUsers = parsed.data.canManageUsers;
	if (parsed.data.managedDomains !== undefined) {
		if (!actorIsPrimary) return NextResponse.json({ error: "Only the primary admin can assign domains" }, { status: 403 });
		if (role !== "admin") return NextResponse.json({ error: "Assign domains to an administrator account" }, { status: 400 });
		const managedIds = [...new Set(parsed.data.managedDomains)];
		if (managedIds.length > 0) {
			const found = await db.select({ id: domains.id }).from(domains).where(inArray(domains.id, managedIds));
			if (found.length !== managedIds.length) return NextResponse.json({ error: "Domain not found" }, { status: 400 });
		}
		await db.update(domains).set({ adminUserId: null }).where(eq(domains.adminUserId, id));
		if (managedIds.length > 0) {
			await db.update(domains).set({ adminUserId: id }).where(inArray(domains.id, managedIds));
			// A domain admin needs the domain and account permissions to manage their domain.
			nextCanManageDomains = true;
			nextCanManageUsers = true;
		}
	} else if (role !== "admin") {
		await db.update(domains).set({ adminUserId: null }).where(eq(domains.adminUserId, id));
	}
	await db.update(users).set({
		role,
		disabled,
		canManageMailboxes: parsed.data.canManageMailboxes,
		...(actorIsPrimary && nextCanManageDomains !== undefined ? { canManageDomains: nextCanManageDomains } : {}),
		...(actorIsPrimary && nextCanManageUsers !== undefined ? { canManageUsers: nextCanManageUsers } : {}),
		...(parsed.data.calendarEnabled !== undefined ? { calendarEnabled: parsed.data.calendarEnabled } : {}),
		...(parsed.data.driveEnabled !== undefined ? { driveEnabled: parsed.data.driveEnabled } : {}),
		...(parsed.data.forwardingEmail !== undefined ? { forwardingEmail: parsed.data.forwardingEmail } : {}),
	}).where(eq(users.id, id));
	// Proofs issued before the address moved no longer apply to this account.
	if (forwardingChanged) await bumpSecurityVersion(db, id);
	return NextResponse.json({ ok: true });
}
