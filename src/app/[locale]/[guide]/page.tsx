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
import { fusionGuides } from "@/lib/fusionGuides";
import { fusionGuideSlugs, isFusionGuideSlug } from "@/lib/fusionGuideRoutes";
import { publicVideoExamples } from "@/lib/publicVideoExamples";
import "../../fusion-guides.css";

type Props = { params: Promise<{ locale: string; guide: string }> };

export function generateStaticParams() {
  return fusionGuideSlugs.map((guide) => ({ locale: "fr", guide }));
}

async function getGuide(params: Props["params"]) {
  const { locale, guide } = await params;
  if (locale !== "fr" || !isFusionGuideSlug(guide)) notFound();
  return { locale, slug: guide, content: fusionGuides[guide] };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, content } = await getGuide(params);
  return {
    title: content.title,
    description: content.introduction,
    alternates: { canonical: `/fr/${slug}` },
    openGraph: {
      title: content.title,
      description: content.introduction,
      url: `/fr/${slug}`,
      locale: "fr_FR",
      images: [{ url: "/og-image.jpg", width: 1200, height: 630 }],
    },
  };
}

export default async function FusionGuidePage({ params }: Props) {
  const { locale, slug, content } = await getGuide(params);
  setRequestLocale(locale);
  const showcase = await getTranslations({ locale, namespace: "ProductShowcase" });
  const example = publicVideoExamples.find(({ id }) => id === content.video);
  return (
    <article className="fusion-home fusion-guide">
      <StructuredData type="page" locale={locale} pageName={content.label} path={`/${slug}`} />
      <header className="section-container fusion-guide-header">
        <nav aria-label="Fil d’Ariane"><Link href="/fr">Accueil</Link><span aria-hidden="true">/</span><span aria-current="page">{content.label}</span></nav>
        <div className={`fusion-guide-hero${example || content.artwork ? " fusion-guide-hero-feature" : ""}`}>
          <div>
            <h1>{content.title}</h1>
            <p>{content.introduction}</p>
            <Link href="/fr#order" className="btn-primary">Personnaliser ma vidéo</Link>
          </div>
          {example ? (
            <figure>
              <video controls playsInline preload="none" src={example.src} poster={example.poster} aria-label={showcase(example.title)} />
              <figcaption>{showcase(example.title)}</figcaption>
            </figure>
          ) : content.artwork && (
            <div className="fusion-guide-artwork" aria-hidden="true">
              <Image src={`/fusion/occasions/${content.artwork}.svg`} width={240} height={180} alt="" unoptimized />
            </div>
          )}
        </div>
      </header>

      {slug === "exemples" && <ProductShowcaseSection />}
      {slug === "tarifs" && <FusionGuidePricing />}
      {slug === "idees-messages" && <FusionMessageIdeas />}

      {content.sections.length > 0 && (
        <div className="section-container fusion-guide-sections">
          {content.sections.map(({ title, text }) => (
            <section key={title}><h2>{title}</h2><p>{text}</p></section>
          ))}
        </div>
      )}
      {content.questions && (
        <section className="section-container fusion-guide-faq">
          <h2>Questions fréquentes</h2>
          {content.questions.map(({ question, answer }) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}
        </section>
      )}

      <FusionGuideDirectory guides={content.related} heading="À découvrir aussi" />
      <footer className="section-container fusion-guide-bottom">
        <Link href="/fr#order" className="btn-primary">Commander ma vidéo</Link>
      </footer>
    </article>
  );
}
