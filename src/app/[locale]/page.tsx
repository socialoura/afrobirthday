import HeroSection from "@/components/sections/HeroSection";
import ProductShowcaseSection from "@/components/sections/ProductShowcaseSection";
import ReactionReelsSection from "@/components/sections/ReactionReelsSection";
import FusionOccasionsSection from "@/components/sections/FusionOccasionsSection";
import FusionGuideDirectory from "@/components/FusionGuideDirectory";
import HowItWorksSection from "@/components/sections/HowItWorksSection";
import LazyOrderFormSection from "@/components/sections/LazyOrderFormSection";
import ScrollToOrderHint from "@/components/ScrollToOrderHint";
import OrderCtaLink from "@/components/OrderCtaLink";
import FAQQuickSection from "@/components/sections/FAQQuickSection";
import TestimonialsSection from "@/components/sections/TestimonialsSection";
import StructuredData from "@/components/StructuredData";
import StickyMobileCTA from "@/components/StickyMobileCTA";
import Image from "next/image";
import { Quote } from "lucide-react";
import { Link } from "@/i18n/navigation";
import "../fusion-home.css";
import "../fusion-extras.css";
import "../fusion-guides.css";

import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { buildAlternates } from "@/lib/seo";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "HomeMeta" });
  const title = t("title");
  const description = t("description");

  return {
    // Absolute: the "%s | AfroBirthday" template lives in [locale]/layout and
    // only applies to child segments, so the home page (same segment) lost
    // the brand in its title when the root layout moved there.
    title: { absolute: `${title} | AfroBirthday` },
    description,
    alternates: buildAlternates(locale, ""),
    openGraph: {
      title,
      description,
      url: `/${locale}`,
      images: [{ url: "/og-image.jpg", width: 1200, height: 630 }],
    },
    twitter: {
      title,
      description,
      images: ["/og-image.jpg"],
    },
  };
}

export default async function Home({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const [{ items }, story, footer, nav] = await Promise.all([
    getTranslations({ locale, namespace: "Testimonials" }).then((t) => ({ items: t.raw("items") as { name: string; location: string; text: string }[] })),
    getTranslations({ locale, namespace: "OurStoryPage" }),
    getTranslations({ locale, namespace: "Footer" }),
    getTranslations({ locale, namespace: "Header.nav" }),
  ]);
  const review = items[2] ?? items[0];

  return (
    <div className="fusion-home">
      <StructuredData type="home" locale={locale} />
      <HeroSection />
      <ReactionReelsSection />
      <ProductShowcaseSection />
      <LazyOrderFormSection
        introduction={review && (
          <figure className="fusion-order-review">
            <Quote size={23} aria-hidden="true" />
            <div>
              <blockquote>{review.text}</blockquote>
              <figcaption>{review.name} · {review.location}</figcaption>
            </div>
          </figure>
        )}
      />
      <div id="fusion-how" className="fusion-how"><HowItWorksSection /></div>
      <FusionOccasionsSection />
      <section id="fusion-story" className="fusion-story">
        <div className="section-container">
          <div className="fusion-story-image">
            <Image src="/showcase_2.jpg" alt={story("creators.images.0.alt")} fill sizes="(max-width: 640px) 100vw, 50vw" />
          </div>
          <div>
            <h2 className="heading-2">{nav("ourStory")}</h2>
            <p>{story("mission.body")}</p>
            <Link className="btn-secondary" href="/our-story">{story("meta.title")}</Link>
          </div>
        </div>
      </section>
      <div className="fusion-reviews"><TestimonialsSection /></div>
      <div id="fusion-faq" className="fusion-faq"><FAQQuickSection /></div>
      {locale === "fr" && <FusionGuideDirectory />}
      <section className="fusion-final">
        <div className="section-container">
          <h2 className="heading-2">{footer("ctaLine")}</h2>
          <OrderCtaLink className="btn-primary" location="fusion_final">{footer("ctaButton")}</OrderCtaLink>
        </div>
      </section>
      <div className="fusion-sticky"><StickyMobileCTA /></div>
      <ScrollToOrderHint />
    </div>
  );
}
