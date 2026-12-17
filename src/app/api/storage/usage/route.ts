import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { requireUser } from "@/lib/auth/cookies";
import { getEnv } from "@/lib/env";
import { normalizeStoragePlan } from "@/lib/plans";
import { getAccountStorageLimit, getAccountStorageUsed } from "@/lib/storage/quota";

export async function GET(request: Request) {
	const env = getEnv();
	let user;
	try {
		user = await requireUser(env, request);
	} catch {
		return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
	}
	const db = getDb(env);
	const [[row], limit, usage] = await Promise.all([
		db
			.select({ storagePlan: users.storagePlan, storageLimitBytes: users.storageLimitBytes })
			.from(users)
			.where(eq(users.id, user.id))
			.limit(1),
		getAccountStorageLimit(db, user.id),
		getAccountStorageUsed(db, user.id),
	]);
	return NextResponse.json(
		{
			used: usage.total,
			limit,
			plan: normalizeStoragePlan(row?.storagePlan),
			customLimit: Boolean(row?.storageLimitBytes && row.storageLimitBytes > 0),
			breakdown: {
				drive: usage.drive,
				email: usage.email,
				other: usage.other,
			},
		},
		{ headers: { "Cache-Control": "no-store" } },
	);
}
