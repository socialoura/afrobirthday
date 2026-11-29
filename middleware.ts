import { NextResponse, type NextRequest } from "next/server";
import createMiddleware from "next-intl/middleware";
import { defaultLocale, locales, localePreferenceCookie } from "./src/i18n/config";

const routing = {
  locales,
  defaultLocale,
  localePrefix: "always",
  localeDetection: true,
  localeCookie: localePreferenceCookie,
  alternateLinks: false, // Each indexable page declares its real translations in metadata.
} as const;

const intlMiddleware = createMiddleware(routing);

export default function middleware(request: NextRequest) {
  // skipTrailingSlashRedirect (next.config.mjs, kept for the PostHog /ingest
  // proxy, which this middleware never sees) meant /fr/ and /fr both answered
  // 200; Search Console listed them as separate pages. One canonical form.
  const { pathname, search } = request.nextUrl;
  if (pathname.length > 1 && pathname.endsWith("/")) {
    // A plain URL: NextURL (request.nextUrl.clone()) re-applies the trailing
    // slash it was parsed with, which turned this into a redirect loop.
    const target = new URL(pathname.replace(/\/+$/, "") + search, request.url);
    return NextResponse.redirect(target, 308);
  }

  const response = intlMiddleware(request);
  // The language links write the preference when the visitor chooses a language.
  // Rendering or prefetching another locale must not overwrite that choice.
  // next-intl only sets the locale cookie here. The geo cookie is added below.
  response.headers.delete("Set-Cookie");
  if (pathname === "/" && response.headers.has("location")) {
    response.headers.append("Vary", "Accept-Language, Cookie");
    response.headers.set("Cache-Control", "private, no-store");
  }

  // Storefront pages are static, so the browser learns the visitor's country
  // from this cookie to decide whether to show the cookie banner
  // (src/lib/consent.ts).
  const country = request.headers.get("x-vercel-ip-country");
  if (country && request.cookies.get("ab_geo")?.value !== country) {
    response.cookies.set("ab_geo", country, {
      path: "/",
      maxAge: 60 * 60 * 24,
      sameSite: "lax",
    });
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!api|_next|admin|success|paypal|v/|ingest|.*\\..*).*)",
  ],
};
