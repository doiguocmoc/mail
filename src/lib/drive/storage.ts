import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { appSettings } from "@/db/schema";
import { getAccountStorageLimit, getAccountStorageUsed, hasAccountStorageSpace } from "@/lib/storage/quota";

export { hasAccountStorageSpace };

/** Per-user storage cap in bytes (account plan when `ownerId` is passed, or global Drive setting). */
export async function getDriveStorageLimit(env: AppEnv, ownerId?: string): Promise<number | null> {
	if (ownerId) {
		return getAccountStorageLimit(getDb(env), ownerId);
	}
	const [settings] = await getDb(env).select({ limit: appSettings.driveStorageLimitBytes }).from(appSettings).where(eq(appSettings.id, "default")).limit(1);
	return settings?.limit && settings.limit > 0 ? settings.limit : null;
}

export async function getDriveStorageUsed(db: ReturnType<typeof getDb>, ownerId: string): Promise<number> {
	return (await getAccountStorageUsed(db, ownerId)).total;
}
