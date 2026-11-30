import OrderCtaLink from "@/components/OrderCtaLink";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import StructuredData from "@/components/StructuredData";
import FusionGuideDirectory from "@/components/FusionGuideDirectory";
import FusionGuidePricing from "@/components/FusionGuidePricing";
import FusionMessageIdeas from "@/components/FusionMessageIdeas";
import ProductShowcaseSection from "@/components/sections/ProductShowcaseSection";
import { getFusionGuideCatalog, guideDetails } from "@/lib/fusionGuides";
import { locales } from "@/i18n/config";
import { buildAlternates } from "@/lib/seo";
import { fusionGuideSlugs, getFusionGuideId, getFusionGuidePath, getFusionGuideSlug } from "@/lib/fusionGuideRoutes";
import { publicVideoExamples } from "@/lib/publicVideoExamples";
import "../../fusion-guides.css";

type Props = { params: Promise<{ locale: string; guide: string }> };

export function generateStaticParams({ params }: { params: { locale: string } }) {
  const locale = locales.find((language) => language === params.locale);
  return locale ? fusionGuideSlugs.map((guide) => ({ guide: getFusionGuideSlug(locale, guide) })) : [];
}

async function getGuide(params: Props["params"]) {
  const { locale: segment, guide } = await params;
  const locale = locales.find((language) => language === segment);
  if (!locale) notFound();
  const id = getFusionGuideId(locale, guide);
  if (!id) notFound();
  const catalog = await getFusionGuideCatalog(locale);
  return { locale, id, path: getFusionGuidePath(locale, id), content: catalog.guides[id], ideas: catalog.ideas };
}

const socialLocales = {
  en: "en_US", fr: "fr_FR", es: "es_ES", de: "de_DE", it: "it_IT", pt: "pt_BR",
  nl: "nl_NL", ar: "ar_SA", hi: "hi_IN", zh: "zh_CN", ru: "ru_RU",
} as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, id, content } = await getGuide(params);
  const alternates = buildAlternates(locale, (language) => getFusionGuidePath(language, id));
  const socialTitle = { title: content.title, description: content.introduction };
  return {
    ...socialTitle,
    alternates,
    openGraph: {
      ...socialTitle,
      url: alternates.canonical,
      locale: socialLocales[locale],
      images: [{ url: "/og-image.jpg", width: 1200, height: 630 }],
    },
    twitter: { ...socialTitle, card: "summary_large_image", images: ["/og-image.jpg"] },
  };
}

export default async function FusionGuidePage({ params }: Props) {
  const { locale, id, path, content, ideas } = await getGuide(params);
  setRequestLocale(locale);
  const [showcase, t] = await Promise.all([
    getTranslations({ locale, namespace: "ProductShowcase" }),
    getTranslations({ locale, namespace: "GuideUI" }),
  ]);
  const { video, artwork, related } = guideDetails[id];
  const example = publicVideoExamples.find((item) => item.id === video);
  return (
    <article className="fusion-home fusion-guide">
      <StructuredData type="page" locale={locale} pageName={content.label} path={path} />
      <header className="section-container fusion-guide-header">
        <nav aria-label={t("breadcrumb")}><Link href={`/${locale}`}>{t("home")}</Link><span aria-hidden="true">/</span><span aria-current="page">{content.label}</span></nav>
        <div className={`fusion-guide-hero${example || artwork ? " fusion-guide-hero-feature" : ""}`}>
          <div>
            <h1>{content.title}</h1>
            <p>{content.introduction}</p>
            <OrderCtaLink location="guide_hero" className="btn-primary">{t("personalize")}</OrderCtaLink>
          </div>
          {example ? (
            <figure>
              <video controls playsInline preload="none" src={example.src} poster={example.poster} aria-label={showcase(example.title)} />
              <figcaption>{showcase(example.title)}</figcaption>
            </figure>
          ) : artwork && (
            <div className="fusion-guide-artwork" aria-hidden="true">
              <Image src={`/fusion/occasions/${artwork}.svg`} width={240} height={180} alt="" unoptimized />
            </div>
          )}
        </div>
      </header>

      {id === "exemples" && <ProductShowcaseSection />}
      {id === "tarifs" && <FusionGuidePricing />}
      {id === "idees-messages" && <FusionMessageIdeas ideas={ideas} />}

      {content.sections.length > 0 && (
        <div className="section-container fusion-guide-sections">
          {content.sections.map(({ title, text }) => (
            <section key={title}><h2>{title}</h2><p>{text}</p></section>
          ))}
        </div>
      )}
      {content.questions && (
        <section className="section-container fusion-guide-faq">
          <h2>{t("faq")}</h2>
          {content.questions.map(({ question, answer }) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}
        </section>
      )}

      <FusionGuideDirectory locale={locale} guides={related} related />
      <footer className="section-container fusion-guide-bottom">
        <OrderCtaLink location="guide_footer" className="btn-primary">{t("order")}</OrderCtaLink>
      </footer>
    </article>
  );
}
