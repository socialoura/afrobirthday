import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { AppLocale } from "@/i18n/config";
import { getFusionGuideCatalog } from "@/lib/fusionGuides";
import { fusionGuideSlugs, getFusionGuidePath, type FusionGuideSlug } from "@/lib/fusionGuideRoutes";

export default async function FusionGuideDirectory({ locale, guides = fusionGuideSlugs, related = false }: {
  locale: AppLocale;
  guides?: readonly FusionGuideSlug[];
  related?: boolean;
}) {
  const [{ guides: copy }, t] = await Promise.all([
    getFusionGuideCatalog(locale),
    getTranslations({ locale, namespace: "GuideUI" }),
  ]);
  return (
    <section className="fusion-guide-directory" id="fusion-guides">
      <div className="section-container">
        <h2>{t(related ? "related" : "directory")}</h2>
        <ul role="list">
          {guides.map((guide) => (
            <li key={guide}>
              <Link href={`/${locale}${getFusionGuidePath(locale, guide)}`}>{copy[guide].label}</Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
