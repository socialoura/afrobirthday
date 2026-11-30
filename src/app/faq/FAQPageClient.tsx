"use client";

import OrderCtaLink from "@/components/OrderCtaLink";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";

type FAQItemContent = { question: string; answer: string };

function FAQItem({ question, answer }: { question: string; answer: string }) {
  return (
    <details className="group border-b border-white/10 last:border-0">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 text-start text-white hover:text-primary [&::-webkit-details-marker]:hidden">
        <span className="font-medium">{question}</span>
        <ChevronDown size={20} aria-hidden="true" className="shrink-0 text-white/70 transition-transform group-open:rotate-180" />
      </summary>
      <p className="pb-5 text-white/60">{answer}</p>
    </details>
  );
}

export default function FAQPageClient({ extraItems = [] }: { extraItems?: FAQItemContent[] }) {
  const t = useTranslations("FAQPage");
  // Published entries first: they are the deliberate additions.
  const templateFaqs = t.raw("items") as FAQItemContent[];
  const seen = new Set(extraItems.map((e) => e.question.trim().toLowerCase()));
  const faqs = [...extraItems, ...templateFaqs.filter((f) => !seen.has(f.question.trim().toLowerCase()))];

  return (
    <div className="pt-32 md:pt-40 pb-20 bg-dark relative overflow-hidden">
      <div className="section-container relative">
        <div className="absolute inset-0 bg-gradient-to-b from-primary/5 via-transparent to-accent/5 pointer-events-none -z-10" />
        <div className="text-center mb-12 relative">
          <h1 className="heading-1 mb-4 text-white">{t("title")}</h1>
          <p className="text-white/60 text-lg max-w-2xl mx-auto">
            {t("intro")}{" "}
            <a href="mailto:support@afrobirthday.com" className="text-primary underline underline-offset-2 hover:no-underline">
              {t("contactLink")}
            </a>
          </p>
        </div>

        <div className="max-w-3xl mx-auto glass-card rounded-2xl p-6 md:p-8 mb-12 relative">
          {faqs.map((faq, index) => (
            <FAQItem key={index} question={faq.question} answer={faq.answer} />
          ))}
        </div>

        <div className="text-center relative">
          <div className="glass-card p-8 rounded-2xl max-w-xl mx-auto mb-8">
            <h3 className="heading-3 mb-3 text-white">{t("still.title")}</h3>
            <p className="text-white/60 mb-4">{t("still.subtitle")}</p>
            <a href="mailto:support@afrobirthday.com" className="btn-outline inline-block">
              {t("still.email")}
            </a>
          </div>

          <OrderCtaLink location="faq" className="btn-primary text-lg px-8 py-4 inline-flex items-center gap-2">
            {t("cta")}
            <ChevronRight size={20} />
          </OrderCtaLink>
        </div>
      </div>
    </div>
  );
}
