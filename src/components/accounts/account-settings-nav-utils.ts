import type { AccountSettingsNavItem } from "./account-settings-nav-types";

export const accountSettingsNavItems: AccountSettingsNavItem[] = [
	{ segment: "", labelKey: "accountSettings.details" },
	{ segment: "mailboxes", labelKey: "accountSettings.mailboxes" },
	{ segment: "password", labelKey: "accountSettings.password" },
	{ segment: "permissions", labelKey: "accountSettings.permissions" },
];

export function getAccountSettingsHref(accountId: string, segment: AccountSettingsNavItem["segment"]): string {
	return `/accounts/${accountId}${segment ? `/${segment}` : ""}`;
}

export function isActiveAccountSettingsPath(pathname: string, href: string): boolean {
	return pathname === href;
}
