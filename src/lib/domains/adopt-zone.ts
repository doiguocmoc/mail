import { ne } from "drizzle-orm";
import { getDb } from "@/db";
import { domains } from "@/db/schema";

/**
 * A parent or child of a hostname must belong to the same account.
 */
export async function assertNoRelatedDomain(db: ReturnType<typeof getDb>, userId: string, hostname: string): Promise<void> {
	const others = await db.select({ hostname: domains.hostname }).from(domains).where(ne(domains.userId, userId));
	if (others.some((other) => other.hostname.endsWith(`.${hostname}`) || hostname.endsWith(`.${other.hostname}`))) {
		throw new Error("A parent domain or subdomain is already registered to another account");
	}
}
