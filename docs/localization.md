# Interface languages

LBK Mail has two interface languages: Tiếng Việt (Vietnamese, the default) and English. This page shows contributors how to add one.

## Change language

Choose it on the homepage or sign-in page, or under **Settings → Account → General**.

The choice applies at once and is saved in a browser cookie for one year. All accounts in that browser share it. Without cookies it lasts until reload. Other open tabs update only after reload.

## Add a language

You need a source checkout.

1. Copy the English file, using the language code (BCP 47):

   ```bash
   cp src/lib/i18n/en.json public/locales/<code>.json
   ```

2. Translate the values. Keep the keys.
3. Register it in `src/lib/i18n/locales.ts`, with its native name:

   ```ts
   // Inside locales:
   es: { label: "Español" },
   ```

   For right-to-left languages, add `dir: "rtl"`.

4. Test:

   ```bash
   node --test tests/i18n.test.mjs
   npm run lint
   npx tsc --noEmit
   ```

No other code changes are needed.

## Translate in code

| Where | Use |
| --- | --- |
| Client components | `useLanguage().t(key, vars?)` |
| Server code | `createTranslator(locale)` from `src/lib/i18n/utils.ts` |

- Insert values with `{name}`.
- Plurals: add `key.one`, `key.other` (and others such as `few`), then call `t("key", { count })`.
- New keys go in `en.json` and all other catalogs together. A missing key falls back to English.
- Never translate routes, storage keys, permission checks, API values or user content.
- Replace text in small steps, not the whole app at once.

## How it works

- Catalogs are flat JSON. English and Vietnamese are bundled in the app; other registered catalogs load from `/locales/<code>.json`.
- The root layout reads the `lbkmail-locale` cookie (`Path=/`, `SameSite=Lax`, `Secure` on HTTPS), so pages render per request. Unknown values fall back to Vietnamese.
- Date and time formats are not translated.

## Supported languages

| Language | Code | Default |
| --- | --- | --- |
| Tiếng Việt (Vietnamese) | `vi` | Yes |
| English | `en` | No |

## Troubleshooting

| Problem | Cause | Fix |
| --- | --- | --- |
| Language resets | Cookies blocked | Allow cookies |
| Test fails | Missing keys | Add every English key |
| Text stays English | Key not translated | Add it to the catalog |
