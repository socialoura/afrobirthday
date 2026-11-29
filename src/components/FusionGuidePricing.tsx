"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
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
  const guide = useTranslations("GuideUI");
  const locale = useLocale();
  const [currency, setCurrency] = useState<CurrencyCode>();
  const [prices, setPrices] = useState<PriceSettings>();
  const [loadingPrices, setLoadingPrices] = useState(true);
  const { rates, loading } = useExchangeRates();

  useEffect(() => {
    setCurrency(visitorCurrency(getGeoCountry(), navigator.language || "en-US"));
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
    if (!prices || !currency) return;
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
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(value);
  }

  const base = price("base");
  const express = price("expressDelivery");
  const music = price("customSong");
  const priceText = base ?? (loadingPrices || (prices && loading) ? guide("priceLoading") : guide("priceFallback"));

  return (
    <section className="section-container fusion-guide-pricing" aria-label={guide("priceRegion")}>
      <div className="fusion-guide-price-card">
        <h2>{t("productName")}</h2>
        <p className="fusion-guide-price" data-available={Boolean(base)} aria-live="polite">{priceText}</p>
        <p>{guide("priceDetails")}</p>
        <dl>
          <div><dt>{t("summary.standardDelivery")} <small>{t("delivery.standard.time")}</small></dt><dd>{t("delivery.standard.price")}</dd></div>
          <div><dt>{t("summary.items.express")} <small>{t("delivery.express.time")}</small></dt><dd>{express ? `+${express}` : guide("priceForm")}</dd></div>
        </dl>
      </div>
      <div className="fusion-guide-price-card">
        <h2>{guide("options")}</h2>
        <dl>
          <div><dt>{t("summary.items.customSong")} <small>{guide("audio")}</small></dt><dd>{music ? `+${music}` : guide("priceForm")}</dd></div>
        </dl>
        <p className="fusion-guide-price-note">{guide("priceNote")}</p>
      </div>
    </section>
  );
}
