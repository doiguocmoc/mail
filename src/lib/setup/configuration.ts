import { getDatabaseConfig } from "@/db/with-database";
import type { SetupRequirementCheck } from "./types";

export function getSetupRequirementChecks(env: AppEnv): SetupRequirementCheck[] {
	const database = getDatabaseConfig(env);
	const mailer = env.EMAIL as unknown as { configured?: boolean };
	const smtpHost = env.SMTP_HOST?.trim();
	return [
		{
			key: "Database",
			configured: !!env.DB,
			message: database.driver === "d1" ? "DATA_DIR must be writable; the SQLite database is created there on start." : "DATABASE_URL must be reachable; migrations are applied on start.",
		},
		{
			key: "Outbound mail",
			configured: mailer?.configured === true,
			message: "Set SMTP_URL (and SMTP_HOST for the SMTP provider) to your local Postfix or another SMTP server. Receiving works without it.",
		},
		{
			key: "SMTP provider",
			configured: !!smtpHost,
			message: "Set SMTP_HOST, SMTP_PORT and SMTP_SECURITY to the local SMTP server (Postfix on the host).",
		},
	];
}
