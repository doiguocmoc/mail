import { matchesPageSearch } from "@/components/admin-search-utils";
import type { TranslationKey } from "@/lib/i18n/types";
import type { SettingsNavSection } from "./settings-nav-types";

export const settingsNavSections: SettingsNavSection[] = [
	{
		labelKey: "settings.nav.general",
		items: [
			{
				href: "/settings/appearance",
				searchPrefixes: ["settingsPage.appearance.", "settings.theme.", "settings.reading.", "settings.threading."],
				labelKey: "settings.nav.appearance",
			},
			{
				href: "/settings/inbox",
				searchPrefixes: ["settingsPage.inbox.", "settings.recipient.", "settings.compose.", "settings.forwarding.", "settings.shortcuts.", "settings.notifications.", "settings.push.", "settings.spam.", "settings.promotions.", "settings.remoteContent.", "settings.trash.", "settings.autoReply."],
				labelKey: "settings.nav.inbox",
			},
			{
				href: "/settings/account",
				searchPrefixes: ["accountSettings.", "settings.account.", "settings.profile.", "settings.timeZone.", "settings.signature.", "avatar.", "language."],
				labelKey: "settings.nav.account",
			},
			{
				href: "/settings/security",
				searchPrefixes: ["settingsPage.security.", "settings.password.", "signIn.", "passkey.", "twoStep.", "mfa.", "devices."],
				labelKey: "settings.nav.security",
			},
			{
				href: "/settings/app-passwords",
				searchPrefixes: ["appPasswords.", "settingsPage.appPasswords.", "emailClients."],
				labelKey: "settings.nav.appPasswords",
			},
			/* API Keys & MCP disabled — uncomment to re-enable
			{
				href: "/settings/api-keys",
				searchPrefixes: ["apiKeys."],
				labelKey: "settings.nav.apiKeys",
			},
			{
				href: "/settings/mcp-credentials",
				searchPrefixes: ["mcp."],
				labelKey: "settings.nav.mcpCredentials",
			},
			*/
			{
				href: "/settings/rules",
				searchPrefixes: ["rules.", "routing."],
				labelKey: "settings.nav.rules",
			},
		],
	},
	{
		labelKey: "settings.nav.mailbox",
		items: [
			/* Mailboxes hidden in Settings — uncomment to re-enable (already in Admin)
			{
				href: "/settings/mailboxes",
				searchPrefixes: ["mailboxes.", "mailbox.", "aliases."],
				labelKey: "admin.nav.mailboxes",
				requiresMailboxAccess: true,
			},
			*/
			{
				href: "/settings/import",
				searchPrefixes: ["import.", "importPage.", "importJobs."],
				labelKey: "settings.nav.import",
			},
			{
				href: "/settings/export",
				searchPrefixes: ["export."],
				labelKey: "settings.nav.export",
			},
		],
	},
];

export function filterSettingsNavSections(
	query: string,
	canManageMailboxes: boolean,
	t: (key: TranslationKey) => string,
): SettingsNavSection[] {
	return settingsNavSections
		.map((section) => ({
			...section,
			items: section.items.filter(
				(item) =>
					(!item.requiresMailboxAccess || canManageMailboxes) &&
					matchesPageSearch(query, item.searchPrefixes, [t(item.labelKey), t(section.labelKey)], t),
			),
		}))
		.filter((section) => section.items.length > 0);
}

export function isActiveSettingsPath(pathname: string, href: string): boolean {
	return pathname === href || pathname.startsWith(`${href}/`);
}
