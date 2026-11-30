"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { ORDER_DRAFT_STORAGE_KEY } from "@/lib/utils";
import { ANALYTICS_EVENTS, forwardToAdPlatforms } from "@/lib/analyticsEvents";
import { clearPhotoDraft } from "@/lib/photoDraft";

type OrderSummary = { status: string; value: number; currency: string; valueUsd: number };

/**
 * The webhook may land a moment after the redirect: retry for about 30 s.
 * Ten seconds was not enough: in Nov 2026 PostHog had paid sessions
 * (payment_succeeded) with no order_completed, which split the funnel.
 */
async function fetchPaidSummary(orderId: string): Promise<OrderSummary | null> {
  for (let attempt = 0; attempt < 15; attempt++) {
    try {
      const res = await fetch(`/api/order-summary?orderId=${encodeURIComponent(orderId)}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const summary = (await res.json()) as OrderSummary;
        if (summary.status === "paid") return summary;
      }
    } catch {
      // network blip: retry
    }
    await new Promise((r) => setTimeout(r, 2_000));
  }
  return null;
}

/**
 * Reports the purchase once per order. Amount and currency come from the
 * order in the database: the URL values could be missing (they used to fall
 * back to 1.0) or edited, and ad platforms bid on this number.
 */
export default function PostHogPurchaseCompleted() {
  const searchParams = useSearchParams();

  useEffect(() => {
    const orderId = searchParams.get("orderId") ?? "";
    if (!orderId) return;
    // A refused or abandoned redirect payment (Alipay) is sent back to the
    // form by ConfirmRedirectPayment: keep its draft, report no purchase.
    const redirectStatus = searchParams.get("redirect_status");
    if (redirectStatus === "failed" || redirectStatus === "canceled") return;

    try {
      window.localStorage.removeItem(ORDER_DRAFT_STORAGE_KEY);
    } catch {
      // ignore
    }
    clearPhotoDraft();

    const key = `posthog_purchase_sent_${orderId}`; // Keep the existing browser conversion deduplication key.
    try {
      if (window.localStorage.getItem(key) === "1") return;
    } catch {
      // ignore
    }

    let cancelled = false;
    fetchPaidSummary(orderId).then((summary) => {
      if (cancelled || !summary) return;
      forwardToAdPlatforms(ANALYTICS_EVENTS.ORDER_COMPLETED, {
        order_id: orderId,
        value: summary.value,
        currency: summary.currency,
        value_usd: summary.valueUsd,
      });
      try {
        window.localStorage.setItem(key, "1");
      } catch {
        // ignore
      }
    });
    return () => {
      cancelled = true;
    };
  }, [searchParams]);

  return null;
}
