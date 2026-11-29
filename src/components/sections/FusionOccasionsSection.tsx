"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import OrderCtaLink from "@/components/OrderCtaLink";

const occasions = [
  "birthday", "retirement", "anniversary", "wedding", "graduation", "baby",
  "teachers", "congratulations", "recognition", "thankyou", "getwell", "memorial",
] as const;

const extraOccasions = [
  { event: "mothers", artwork: "getwell" },
  { event: "fathers", artwork: "thankyou" },
  { event: "farewell", artwork: "retirement" },
] as const;

const guidesByOccasion: Record<string, string> = {
  retirement: "/fr/cadeau-depart-retraite",
  anniversary: "/fr/cadeau-anniversaire-mariage",
};

export default function FusionOccasionsSection() {
  const t = useTranslations("FusionOccasions");
  const locale = useLocale();
  const [expanded, setExpanded] = useState(false);
  const cards = occasions.map((event) => ({ event, artwork: event }));

  function renderCard({ event, artwork }: { event: string; artwork: string }) {
    const guide = locale === "fr" ? guidesByOccasion[event] : undefined;
    return (
      <li key={event} className="fusion-occasion-card">
        <Image src={`/fusion/occasions/${artwork}.svg`} width={144} height={95} alt="" unoptimized />
        <h3>{guide ? <Link href={guide} className="hover:underline">{t(event)}</Link> : t(event)}</h3>
        <OrderCtaLink location={`occasion_${event}`} className="btn-primary">{t("start")}</OrderCtaLink>
      </li>
    );
  }

  return (
    <section className="fusion-occasions" id="fusion-occasions" aria-labelledby="fusion-occasions-title">
      <header className="fusion-occasions-header">
        <h2 id="fusion-occasions-title">{t("title")}</h2>
        <p>{t.rich("subtitle", { strong: (text) => <strong>{text}</strong> })}</p>
        <button type="button" className="btn-secondary" aria-expanded={expanded} aria-controls="fusion-occasions-extra" onClick={() => setExpanded(!expanded)}>
          {t(expanded ? "less" : "more")} <ArrowRight size={20} aria-hidden="true" />
        </button>
      </header>
      <ul className="fusion-occasion-grid">{cards.map(renderCard)}</ul>
      <ul id="fusion-occasions-extra" className="fusion-occasion-grid" hidden={!expanded}>{extraOccasions.map(renderCard)}</ul>
    </section>
  );
}
