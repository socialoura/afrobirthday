import type { MetadataRoute } from "next";
import { locales } from "@/i18n/config";
import { buildAlternates } from "@/lib/seo";
import { SITE_URL } from "@/lib/siteUrl";
import { SEO_STATIC_PATHS } from "@/lib/seoUrls";

import { fusionGuideSlugs, getFusionGuidePath } from "@/lib/fusionGuideRoutes";

const SITE = SITE_URL;

// Shared with the indexation probe, so the pages declared to Google and the
// pages whose indexing is measured can never drift apart.
const STATIC_PATHS = SEO_STATIC_PATHS;

export default function sitemap(): MetadataRoute.Sitemap {
  const paths = [
    ...STATIC_PATHS,
    ...fusionGuideSlugs.map((guide) => (locale: (typeof locales)[number]) => getFusionGuidePath(locale, guide)),
  ];
  return paths.flatMap((path) =>
    locales.map((locale) => {
      const { canonical, languages } = buildAlternates(locale, path);
      return {
        url: `${SITE}${canonical}`,
        changeFrequency: typeof path === "function" ? "monthly" as const : "weekly" as const,
        priority: path === "" ? 1 : path === "/personalized-birthday-video" ? 0.9 : 0.7,
        alternates: {
          languages: Object.fromEntries(
            Object.entries(languages).map(([language, href]) => [language, `${SITE}${href}`])
          ),
        },
      };
    })
  );
}
