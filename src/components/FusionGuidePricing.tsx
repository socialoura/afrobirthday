"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useExchangeRates } from "@/lib/useExchangeRates";
import { visitorCurrency, type CurrencyCode } from "@/lib/utils";
import { getGeoCountry } from "@/lib/consent";
import { resolveLocalPriceComponent } from "@/lib/currency";

type PriceKey = "base" | "expressDelivery" | "customSong";
type PriceSettings = Record<PriceKey, number> & {
  overrides?: Partial<Record<CurrencyCode, Partial<Record<PriceKey, number>>>>;
};

export default function FusionGuidePricing() {
  const t = useTranslations("OrderForm");
  const [visitor, setVisitor] = useState<{ locale: string; currency: CurrencyCode }>();
  const [prices, setPrices] = useState<PriceSettings>();
  const [loadingPrices, setLoadingPrices] = useState(true);
  const { rates, loading } = useExchangeRates();

  useEffect(() => {
    const locale = navigator.language || "en-US";
    setVisitor({ locale, currency: visitorCurrency(getGeoCountry(), locale) });
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/pricing", { signal: controller.signal });
        if (response.ok) setPrices(await response.json());
      } catch {
        // The checkout still provides the price if pricing cannot load here.
      } finally {
        if (!controller.signal.aborted) setLoadingPrices(false);
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  function price(key: PriceKey) {
    if (!prices || !visitor) return;
    const { locale, currency } = visitor;
    const override = prices.overrides?.[currency]?.[key];
    const hasOverride = typeof override === "number" && Number.isFinite(override) && override >= 0;
    if (!hasOverride && currency !== "USD" && currency !== "EUR" && loading) return;
    const value = resolveLocalPriceComponent({
      component: key,
      usdPrice: prices[key],
      currency,
      rate: currency === "USD" ? 1 : (rates[currency] ?? 1),
      override,
    });
    if (!Number.isFinite(value) || value < 0) return;
    return new Intl.NumberFormat(currency === "USD" ? "en-US" : locale, {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(value);
  }

  const base = price("base");
  const express = price("expressDelivery");
  const music = price("customSong");
  const priceText = base ?? (loadingPrices || (prices && loading) ? "Chargement du tarif…" : "Prix affiché dans le formulaire de commande");

  return (
    <section className="section-container fusion-guide-pricing" aria-label="Prix et options">
      <div className="fusion-guide-price-card">
        <h2>{t("productName")}</h2>
        <p className="fusion-guide-price" data-available={Boolean(base)} aria-live="polite">{priceText}</p>
        <p>Une vidéo tournée avec ta photo et ton message.</p>
        <dl>
          <div><dt>{t("summary.standardDelivery")} <small>{t("delivery.standard.time")}</small></dt><dd>{t("delivery.standard.price")}</dd></div>
          <div><dt>{t("summary.items.express")} <small>{t("delivery.express.time")}</small></dt><dd>{express ? `+${express}` : "Tarif dans le formulaire"}</dd></div>
        </dl>
      </div>
      <div className="fusion-guide-price-card">
        <h2>Options de personnalisation</h2>
        <dl>
          <div><dt>{t("summary.items.customSong")} <small>Ajoute un lien ou un fichier audio.</small></dt><dd>{music ? `+${music}` : "Tarif dans le formulaire"}</dd></div>
        </dl>
        <p className="fusion-guide-price-note">Le formulaire affiche le total avec les options choisies avant le paiement.</p>
      </div>
    </section>
  );
}
