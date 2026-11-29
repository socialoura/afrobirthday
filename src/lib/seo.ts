import { locales, defaultLocale, type AppLocale } from "@/i18n/config";

/**
 * Builds the `alternates` object expected by Next.js `Metadata`, including
 * canonical + hreflang languages + x-default. Pass the path without the
 * locale segment, e.g. "/faq", "/about", or "" for the root.
 */
export function buildAlternates(locale: string, path: string | ((language: AppLocale) => string) = "") {
  const pathFor = (language: AppLocale) => {
    const value = typeof path === "function" ? path(language) : path;
    return value === "/" ? "" : value;
  };
  const languages = Object.fromEntries(
    locales.map((l) => [l, `/${l}${pathFor(l)}`])
  );
  return {
    canonical: languages[locale],
    languages: {
      ...languages,
      "x-default": languages[defaultLocale],
    },
  };
}
