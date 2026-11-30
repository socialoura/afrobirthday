import { ANALYTICS_EVENTS } from "@/lib/analyticsEvents";
import type { EmailCampaign } from "@/lib/campaign";
import { createHmac } from "node:crypto";
import { beginPostHogPurchaseAttempt, getOrdersPendingPostHogPurchase, markPostHogPurchaseSent, type Order } from "@/lib/db";
import { sanitizePostHogOrderContext } from "@/lib/posthogOrderContext";

/**
 * Server-side analytics, for the things the browser cannot see.
 *
 * An e-mail send happens on a cron, with no browser anywhere. Without it the
 * channel has clicks and no sends — a numerator with no denominator, which is
 * not a rate.
 *
 * The campaign travels as a property rather than as its own event name: eight
 * twin events would be impossible to compare against each other.
 */

const INGEST_HOST = "https://eu.i.posthog.com";

/**
 * Fire-and-forget: analytics must never be able to fail a send. The caller is
 * already inside a try/catch for the e-mail itself, and a rejected capture
 * here would abort the loop over the remaining recipients.
 */
async function captureServerEvent(
  event: string,
  distinctId: string,
  properties: Record<string, unknown>
): Promise<void> {
  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
  if (!token || !distinctId) return;

  try {
    await fetch(`${INGEST_HOST}/i/v0/e/`, {
      method: "POST",
      signal: AbortSignal.timeout(2500),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: token,
        event,
        distinct_id: distinctId,
        properties: { ...properties, $process_person_profile: false, $lib: "afrobirthday-server" },
        timestamp: new Date().toISOString(),
      }),
    });
  } catch (err) {
    console.error(`PostHog server capture failed (${event}):`, err);
  }
}

/**
 * One event per message sent, with a server-only pseudonym for the recipient.
 */
export async function trackEmailSent(
  campaign: EmailCampaign,
  email: string,
  properties: Record<string, unknown> = {}
): Promise<void> {
  const secret = process.env.ADMIN_TOKEN_SECRET;
  const normalizedEmail = email.trim().toLowerCase();
  if (!secret || !normalizedEmail) return;
  const recipient = createHmac("sha256", secret).update("posthog/email/" + normalizedEmail).digest("hex");
  await captureServerEvent(ANALYTICS_EVENTS.EMAIL_SENT, `recipient:${recipient}`, {
    campaign,
    ...properties,
  });
}

/** Retries keep the original timestamp, distinct id and order-specific event UUID. */
export async function trackPaidOrder(order: Order): Promise<boolean> {
  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
  const eventId = order.posthog_purchase_uuid;
  if (!token || !order.posthog_paid_at || !eventId || order.posthog_sent_at ||
      (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production")) return false;
  const context = sanitizePostHogOrderContext({
    distinctId: order.posthog_distinct_id,
    sessionId: order.posthog_session_id,
  });
  try {
    const attempt = await beginPostHogPurchaseAttempt(order.id);
    if (!attempt) return false;
    const paidAt = new Date(order.posthog_paid_at).toISOString();
    const response = await fetch(`${INGEST_HOST}/i/v1/analytics/events`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "User-Agent": "afrobirthday-server/1.0.0",
        "PostHog-Sdk-Info": "afrobirthday-server/1.0.0",
        "PostHog-Request-Id": order.id,
        "PostHog-Attempt": String(attempt),
        "PostHog-Request-Timestamp": new Date().toISOString(),
      },
      signal: AbortSignal.timeout(2500),
      body: JSON.stringify({ created_at: paidAt, batch: [{
        event: ANALYTICS_EVENTS.ORDER_COMPLETED,
        uuid: eventId,
        distinct_id: context?.distinctId ?? order.id,
        timestamp: paidAt,
        ...(context && { session_id: context.sessionId }),
        options: { process_person_profile: false, disable_skew_correction: true },
        properties: {
          $lib: "afrobirthday-server",
          $host: "www.afrobirthday.com",
          order_id: order.id,
          value: Number(order.total_local ?? order.total_usd),
          value_usd: Number(order.total_usd),
          currency: order.currency || "USD",
          payment_provider: order.payment_provider,
          checkout_variant: order.checkout_variant,
          locale: order.locale,
        },
      }] }),
    });
    if (!response.ok) throw new Error(`PostHog HTTP ${response.status}`);
    const { results } = (await response.json()) as { results?: Record<string, { result: string }> };
    const result = results?.[eventId]?.result;
    if (result !== "ok" && result !== "warning") throw new Error(`PostHog capture ${result ?? "not acknowledged"}`);
    await markPostHogPurchaseSent(order.id);
    return true;
  } catch (error) {
    console.error("PostHog purchase queued for retry:", order.id, error);
    return false;
  }
}

export async function retryPendingPostHogPurchases() {
  if (!process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN ||
      (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production")) return 0;
  const orders = await getOrdersPendingPostHogPurchase();
  const sent = await Promise.all(orders.map(trackPaidOrder));
  return sent.filter(Boolean).length;
}
