/**
 * Public locales. English stays on the unprefixed URLs. Every other locale
 * gets a prefix. Match longer prefixes first so a future `zh-tw` is not
 * captured by `zh`.
 *
 * To add a locale (for example zh-TW or ja):
 * 1. Add its code to LOCALES and a row in LOCALE_SPEC (htmlLang, ogLocale,
 *    hreflang, prefix, and the native name shown in the switcher).
 * 2. Add a Partial<Catalog> module and register it in ./index.ts.
 * 3. Missing catalog keys fall back to English. missingMessageKeys() lists them.
 * Do not redirect `/` from Accept-Language. The explicit URL is the locale.
 */

export const LOCALES = ["en", "zh"] as const;

export type Locale = (typeof LOCALES)[number];

export interface LocaleSpec {
  /** BCP 47 language tag for <html lang>. */
  htmlLang: string;
  /** Open Graph locale, underscore form. */
  ogLocale: string;
  /** hreflang value, including region when it matters. */
  hreflang: string;
  /** URL prefix without a trailing slash. Empty for the default locale. */
  prefix: string;
  /** Native name for the language switcher. Not translated. */
  name: string;
}

export const LOCALE_SPEC: Record<Locale, LocaleSpec> = {
  en: { htmlLang: "en", ogLocale: "en_US", hreflang: "en", prefix: "", name: "English" },
  zh: { htmlLang: "zh-CN", ogLocale: "zh_CN", hreflang: "zh-CN", prefix: "/zh", name: "中文" },
};

export const LANG_COOKIE = "bhk_lang";

const PREFIXED = (LOCALES as readonly Locale[])
  .map((locale) => ({ locale, prefix: LOCALE_SPEC[locale].prefix }))
  .filter((item) => item.prefix.length > 0)
  .sort((a, b) => b.prefix.length - a.prefix.length);

export function isLocale(value: string | undefined | null): value is Locale {
  return !!value && (LOCALES as readonly string[]).includes(value);
}

export function localeFromCookie(value: string | undefined): Locale {
  return isLocale(value) ? value : "en";
}

/** Split a pathname into a locale and the unprefixed path. Unprefixed URLs are English. */
export function stripLocalePrefix(pathname: string): { locale: Locale; path: string; prefixed: boolean } {
  for (const item of PREFIXED) {
    if (pathname === item.prefix) return { locale: item.locale, path: "/", prefixed: true };
    if (pathname.startsWith(`${item.prefix}/`)) {
      const rest = pathname.slice(item.prefix.length);
      return { locale: item.locale, path: rest.length > 0 ? rest : "/", prefixed: true };
    }
  }
  return { locale: "en", path: pathname, prefixed: false };
}

/** Public path for a locale. `path` is unprefixed and starts with `/`. */
export function localizedHref(locale: Locale, path: string): string {
  const prefix = LOCALE_SPEC[locale].prefix;
  if (!prefix) return path;
  if (path === "/") return prefix;
  return `${prefix}${path}`;
}

/** Where the language switcher should send someone so they stay on the same page. */
export function equivalentPublicPath(pathname: string, target: Locale): string {
  const { path } = stripLocalePrefix(pathname);
  return localizedHref(target, path);
}
