"use client";

import { notFound } from "next/navigation";
/* MCP disabled — uncomment to re-enable
import { SettingsHeading } from "@/components/settings/settings-heading";
import { McpCredentialsSettings } from "@/components/settings/mcp-credentials-settings";
import { useLanguage } from "@/components/language-provider";
*/

export default function McpCredentialsSettingsPage() {
	notFound();
	/* MCP disabled — uncomment to re-enable
	const { t } = useLanguage();
	return <div className="space-y-4 pb-4">
		<SettingsHeading title={t("mcp.settings.title")} description={t("mcp.settings.description")} info={t("mcp.settings.descriptionInfo")} />
		<McpCredentialsSettings />
	</div>;
	*/
}
