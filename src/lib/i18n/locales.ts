type LocaleEntry = {
	/** The language's own name, shown in the selector. */
	label: string;
	/** Set for right-to-left scripts. */
	dir?: "rtl";
};

// Register a language here with its native name, and add its catalog as `public/locales/<code>.json`.
// This fork ships only Vietnamese (the default) and English; both catalogs are bundled.
// Types, validation, cookies, SSR and the selector all derive from this registry.
export const locales = {
	vi: { label: "Tiếng Việt" },
	en: { label: "English" },
} satisfies Record<string, LocaleEntry>;

export type Locale = keyof typeof locales;
export const DEFAULT_LOCALE = "vi" satisfies Locale;
export const supportedLocales = Object.keys(locales) as Locale[];
