import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { isUniqueConstraintError } from "@/lib/database-errors";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { domains, mailboxAliases, mailboxes, users } from "@/db/schema";
import { hashPassword } from "@/lib/auth/password";
import { ensureBookingUsername } from "@/lib/booking/username";
import { normalizeRecipientLocalPart } from "@/lib/email/recipient-address";
import { newId } from "@/lib/ids";
import { isReportAddressReserved } from "@/lib/deliverability/report-address";
import { ensureMailboxDomainRouting } from "@/lib/mailboxes/domain-addresses";
import { canActorSetAccountPlan, canActorSetStorageLimitBytes, DEFAULT_STORAGE_PLAN, gbToBytes, normalizeStoragePlan } from "@/lib/plans";
import { getConfiguredPlanLimits } from "@/lib/storage/quota";
import { checkDomainEmailLimit, formatDomainEmailLimitError } from "@/lib/domains/email-limit";
import type { CreateUserAccountInput } from "./types";
import { accountDomainOwnerIds, accountListItemFromUser, domainsForAccountAdmin } from "./utils";

type AccountAdminActor = {
	id: string;
	isPrimaryAdmin?: boolean;
	canManageMailboxes: boolean;
	createdByUserId: string | null;
};

/** Shared by dashboard and admin API/MCP account creation. */
export async function createAccountResponse(env: AppEnv, actor: AccountAdminActor, input: CreateUserAccountInput) {
	const db = getDb(env);
	const adminUserId = actor.id;
	const ownedDomains = await domainsForAccountAdmin(db, actor);
	const primaryDomain = ownedDomains.find((domain) => domain.id === input.domainId);
	if (!primaryDomain) return NextResponse.json({ error: "Domain not found" }, { status: 404 });
	const emailLimit = await checkDomainEmailLimit(db, primaryDomain.id, primaryDomain.maxMailboxes);
	if (!emailLimit.ok) {
		return NextResponse.json(
			{ error: formatDomainEmailLimitError(emailLimit), code: "DOMAIN_EMAIL_LIMIT_REACHED" },
			{ status: 409 },
		);
	}
	const domainPlan = normalizeStoragePlan(primaryDomain.storagePlan);
	const requestedPlan = normalizeStoragePlan(input.storagePlan ?? DEFAULT_STORAGE_PLAN);
	if (!canActorSetAccountPlan(!!actor.isPrimaryAdmin, requestedPlan, domainPlan)) {
		return NextResponse.json({ error: "You cannot assign a plan higher than the domain's plan" }, { status: 403 });
	}
	let customLimitBytes: number | null = null;
	if (input.storageLimitGb !== undefined && input.storageLimitGb !== null) {
		customLimitBytes = gbToBytes(input.storageLimitGb);
		const planLimits = await getConfiguredPlanLimits(db);
		if (!canActorSetStorageLimitBytes(!!actor.isPrimaryAdmin, customLimitBytes, domainPlan, planLimits)) {
			return NextResponse.json({ error: "Only the primary admin can set a storage limit higher than the domain's plan" }, { status: 403 });
		}
	}
	const username = input.username.toLowerCase().trim();
	const email = `${username}@${primaryDomain.hostname}`;
	const requested = [{ domainId: primaryDomain.id, localPart: username }, ...input.aliases];
	const byId = new Map(ownedDomains.map((domain) => [domain.id, domain]));
	const seen = new Set<string>();
	for (const [index, address] of requested.entries()) {
		const domain = byId.get(address.domainId);
		if (!domain || (index > 0 && domain.status !== "active")) {
			return NextResponse.json({ error: "Choose an active alias domain owned by this admin account" }, { status: 400 });
		}
		const localPart = normalizeRecipientLocalPart(address.localPart);
		if (!localPart) return NextResponse.json({ error: "Enter a valid address username" }, { status: 400 });
		if (await isReportAddressReserved(env, domain.id, localPart)) {
			return NextResponse.json({ error: "This address is reserved for DMARC reports" }, { status: 409 });
		}
		const key = `${localPart}@${domain.id}`;
		if (seen.has(key)) {
			return NextResponse.json({ error: "Each alias must be distinct from the primary address and other aliases" }, { status: 400 });
		}
		seen.add(key);
	}
	const [registered] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
	if (registered) return NextResponse.json({ error: "Email already registered" }, { status: 409 });
	const ownerIds = await accountDomainOwnerIds(db, actor);
	// A subquery avoids one bound parameter per selected domain (D1 allows 100).
	const ownedDomainIds = db.select({ id: domains.id }).from(domains).where(or(inArray(domains.userId, ownerIds), eq(domains.adminUserId, actor.id)));
	const [existingMailboxes, existingAliases] = await Promise.all([
		db.select({ domainId: mailboxes.domainId, localPart: mailboxes.localPart }).from(mailboxes).where(inArray(mailboxes.domainId, ownedDomainIds)),
		db.select({ domainId: mailboxAliases.domainId, localPart: mailboxAliases.localPart }).from(mailboxAliases).where(inArray(mailboxAliases.domainId, ownedDomainIds)),
	]);
	if ([...existingMailboxes, ...existingAliases].some((address) => seen.has(`${normalizeRecipientLocalPart(address.localPart)}@${address.domainId}`))) {
		return NextResponse.json({ error: "An email address is already assigned to a mailbox or alias" }, { status: 409 });
	}

	const userId = newId("usr");
	const mailboxId = newId("mbx");
	const mailbox = { id: mailboxId, userId, domainId: primaryDomain.id, localPart: username, displayName: username, useAllDomains: input.useAllDomains };
	let inserted = false;
	try {
		const accountInsert = db.insert(users).values({
			id: userId, email, passwordHash: hashPassword(input.password), name: username,
			role: input.role, createdByUserId: adminUserId, remoteContentMode: "ask",
			keyboardShortcutsEnabled: false, spamStrictness: "normal",
			storagePlan: requestedPlan,
			storageLimitBytes: customLimitBytes,
		}).returning();
		const mailboxInsert = db.insert(mailboxes).values(mailbox);
		// Seven bound columns per alias — the four fields below plus the
		// created_at, enabled and masked defaults: 14 rows fit D1's 100-parameter limit.
		const aliasInserts = Array.from({ length: Math.ceil(input.aliases.length / 14) }, (_, index) =>
			db.insert(mailboxAliases).values(input.aliases.slice(index * 14, (index + 1) * 14).map((alias) => ({
				id: newId("als"), mailboxId, domainId: alias.domainId, localPart: alias.localPart,
			}))),
		);
		// D1 batches are atomic: aliases and their owner either all exist or none do.
		const [accounts] = await db.batch([accountInsert, mailboxInsert, ...aliasInserts]);
		inserted = true;
		await ensureBookingUsername(env, userId, email);
		await ensureMailboxDomainRouting(env, db, mailbox);
		// An admin account created on a domain manages that domain's accounts: grant user management and assign it when free.
		if (input.role === "admin") {
			await db.update(users).set({ canManageUsers: true }).where(eq(users.id, userId));
			await db.update(domains).set({ adminUserId: userId }).where(and(eq(domains.id, primaryDomain.id), isNull(domains.adminUserId)));
		}
		return NextResponse.json({ account: accountListItemFromUser(accounts[0]) }, { status: 201 });
	} catch (error) {
		const cleanup = await Promise.allSettled([
			...(inserted ? [db.delete(users).where(eq(users.id, userId))] : []),
		]);
		if (cleanup.some((result) => result.status === "rejected")) {
			return NextResponse.json({ error: "Account creation failed and cleanup could not finish. Check the account before retrying." }, { status: 502 });
		}
		if (isUniqueConstraintError(error)) {
			return NextResponse.json({ error: "An email address is already assigned" }, { status: 409 });
		}
		return NextResponse.json({ error: "Failed to create account mailbox routing. Please try again." }, { status: 502 });
	}
}
