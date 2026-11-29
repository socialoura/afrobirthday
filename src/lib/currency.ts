import {
  CURRENCY_RATES,
  SUPPORTED_CURRENCIES,
  type CurrencyCode,
} from "@/lib/utils";

/**
 * Stripe "zero-decimal" currencies: their smallest unit is the currency itself,
 * so the amount must NOT be multiplied by 100. Only the ones we actually support
 * are listed here. See https://stripe.com/docs/currencies#zero-decimal
 */
export const ZERO_DECIMAL_CURRENCIES = new Set<CurrencyCode>(["JPY"]);

export function isSupportedCurrency(code: unknown): code is CurrencyCode {
  return (
    typeof code === "string" &&
    (SUPPORTED_CURRENCIES as readonly string[]).includes(code)
  );
}

/**
 * Fetches live USD-based exchange rates server-side (Frankfurter), falling back
 * to the static CURRENCY_RATES table when the provider is unavailable. This is
 * the authoritative source used to charge the customer — the client-sent amount
 * is never trusted.
 */
export async function getServerExchangeRates(): Promise<
  Record<CurrencyCode, number>
> {
  const symbols = SUPPORTED_CURRENCIES.filter((c) => c !== "USD").join(",");
  const url = `https://api.frankfurter.app/latest?from=USD&to=${symbols}`;

  try {
    const res = await fetch(url, { next: { revalidate: 60 * 60 } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const data = (await res.json()) as { rates?: Record<string, number> };

    const rates: Record<CurrencyCode, number> = { ...CURRENCY_RATES };
    for (const code of SUPPORTED_CURRENCIES) {
      if (code === "USD") continue;
      const val = data.rates?.[code];
      if (typeof val === "number" && Number.isFinite(val) && val > 0) {
        rates[code] = val;
      }
    }
    return rates;
  } catch (err) {
    console.error("getServerExchangeRates error:", err);
    return { ...CURRENCY_RATES };
  }
}

/** Converts a decimal amount already expressed in `currency` to Stripe's smallest unit. */
export function toStripeMinor(localAmount: number, currency: CurrencyCode): number {
  return ZERO_DECIMAL_CURRENCIES.has(currency)
    ? Math.round(localAmount)
    : Math.round(localAmount * 100);
}

export type PriceComponents = {
  base: number;
  customSong: number;
  expressDelivery: number;
  danceExtended: number;
};

/** Per-currency manual price overrides; any subset of components may be set. */
export type CurrencyOverride = Partial<PriceComponents>;

export type ResolvedCharge = {
  /** Validated currency that will be charged. */
  currency: CurrencyCode;
  /** USD -> currency rate actually used (1 for overridden components). */
  rate: number;
  /** Human-readable local amount, e.g. 18.39 (EUR) or 2999 (JPY). */
  localAmount: number;
  /** Integer amount in the currency's smallest unit, ready for Stripe. */
  stripeAmount: number;
  /**
   * What `localAmount` is actually worth in USD.
   *
   * Not the same as the USD list price whenever a currency override is in play:
   * a £19.99 override against a $19.99 base is a ~$27 sale, not a $19.99 one.
   * This is the figure revenue reporting must use.
   */
  usdEquivalent: number;
};

const DEFAULT_EUR_BASE_PRICE = 19.99;

/**
 * The EUR base uses the configured local price. EUR add-ons keep numerical
 * parity with the USD price list instead of using legacy EUR overrides.
 */
export function resolveLocalPriceComponent(params: {
  component: keyof PriceComponents;
  usdPrice: number;
  currency: CurrencyCode;
  rate: number;
  override?: number;
}): number {
  const { component, usdPrice, currency, rate, override } = params;
  if (currency === "EUR" && component !== "base") return usdPrice;
  if (typeof override === "number" && Number.isFinite(override) && override >= 0) {
    return override;
  }
  return currency === "EUR" ? DEFAULT_EUR_BASE_PRICE : usdPrice * rate;
}

/** Converts a local amount back to USD at the rate that was used to charge it. */
export function toUsdEquivalent(localAmount: number, rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) return Math.round(localAmount * 100) / 100;
  return Math.round((localAmount / rate) * 100) / 100;
}

/**
 * Resolves the amount to charge in the customer's local currency.
 *
 * Each component follows the same local pricing rules used by the storefront.
 * The exchange rate also converts the final charge to USD for reporting.
 */
export function resolveLocalCharge(params: {
  usdPricing: PriceComponents;
  hasCustomSong: boolean;
  isExpress: boolean;
  hasDanceExtended: boolean;
  currency: CurrencyCode;
  rates: Record<CurrencyCode, number>;
  override?: CurrencyOverride;
}): ResolvedCharge {
  const { usdPricing, hasCustomSong, isExpress, hasDanceExtended, currency, rates, override } = params;
  const rate = rates[currency] ?? CURRENCY_RATES[currency] ?? 1;

  const component = (key: keyof PriceComponents): number => {
    return resolveLocalPriceComponent({
      component: key,
      usdPrice: usdPricing[key],
      currency,
      rate,
      override: override?.[key],
    });
  };

  let local = component("base");
  if (hasCustomSong) local += component("customSong");
  if (isExpress) local += component("expressDelivery");
  if (hasDanceExtended) local += component("danceExtended");

  const stripeAmount = toStripeMinor(local, currency);
  const localAmount = ZERO_DECIMAL_CURRENCIES.has(currency)
    ? stripeAmount
    : stripeAmount / 100;

  return {
    currency,
    rate,
    localAmount,
    stripeAmount,
    usdEquivalent: toUsdEquivalent(localAmount, rate),
  };
}

/** Formats a Stripe (smallest-unit) amount back to a decimal string for display. */
export function formatStripeAmount(
  amount: number,
  currency: string
): string {
  const code = currency.toUpperCase();
  const isZeroDecimal = (ZERO_DECIMAL_CURRENCIES as Set<string>).has(code);
  const value = isZeroDecimal ? amount : amount / 100;
  return `${value.toFixed(isZeroDecimal ? 0 : 2)} ${code}`;
}

/**
 * Formats the amount consistently across the browser callback and Stripe
 * webhook. Whichever concurrent request wins the atomic payment claim should
 * produce the same operator-facing label.
 */
export function formatStripeAmountWithUsd(
  amount: number,
  currency: string,
  usdEquivalent?: string | number | null
): string {
  const local = formatStripeAmount(amount, currency);
  if (currency.toUpperCase() === "USD") return local;

  const usd = Number(usdEquivalent);
  return Number.isFinite(usd) && usd > 0
    ? `${local} (≈ $${usd.toFixed(2)})`
    : local;
}
