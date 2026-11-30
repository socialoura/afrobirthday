import { ga4Event, pixelMeasure } from "@/lib/adPixels";
import { withPostHog } from "@/lib/posthogClient";

/**
 * Every analytics event name the site emits, declared once.
 *
 * Without this list a typo creates a twin event that lives its own life beside
 * the real one, shows up in no funnel, and is only noticed while working out
 * why the numbers don't add up. And with no list at all, nobody knows what is
 * already measured, so events get redeclared, doubled, or forgotten.
 *
 * `captureEvent` is the only way to emit one, and it accepts nothing else.
 * Cross-check the list against the code with `npm run audit:events`.
 */
export const ANALYTICS_EVENTS = {
  // --- top of funnel ---
  /** Any "Order my video" button; `location` says which one (hero, header,
   *  sticky, how_it_works, footer...). 84% of visitors never start the form,
   *  and without this nothing said which entry points get used. */
  ORDER_CTA_CLICKED: "order_cta_clicked",
  SHOWCASE_VIDEO_PLAYED: "showcase_video_played",

  // --- order form ---
  ORDER_FORM_VIEWED: "order_form_viewed",
  ORDER_FORM_STARTED: "order_form_started",
  ORDER_FORM_VALIDATION_FAILED: "order_form_validation_failed",
  PHOTO_SELECTED: "photo_selected",
  PHOTO_UPLOAD_FAILED: "photo_upload_failed",
  MUSIC_SELECTED: "music_selected",
  PROMO_CODE_APPLIED: "promo_code_applied",
  ORDER_FORM_STEP_COMPLETED: "order_form_step_completed",

  // --- payment step ---
  PAYMENT_STEP_VIEWED: "payment_step_viewed",
  /** Card, PayPal and wallet actions, before readiness checks. */
  PAYMENT_CTA_CLICKED: "payment_cta_clicked",
  PAYMENT_BLOCKED_NOT_READY: "payment_blocked_not_ready",
  CHECKOUT_INITIATED: "checkout_initiated",
  PAYMENT_SETUP_FAILED: "payment_setup_failed",
  PAYMENT_FORM_MOUNTED: "payment_form_mounted",
  PAYMENT_ELEMENT_READY: "payment_element_ready",
  PAYMENT_WALLET_AVAILABILITY_CHECKED: "payment_wallet_availability_checked",
  PAYMENT_CANCELLED: "payment_cancelled",
  // The accordion-specific events went with the inline form: the card modal
  // offers one method, so there is nothing to select and no element to fail.
  PAYMENT_SUBMITTED: "payment_submitted",
  PAYMENT_REDIRECT_STARTED: "payment_redirect_started",
  PAYMENT_FAILED: "payment_failed",
  PAYMENT_INCOMPLETE: "payment_incomplete",
  PAYMENT_SUCCEEDED: "payment_succeeded",
  STRIPE_UNAVAILABLE: "stripe_unavailable",

  // --- post-purchase ---
  ORDER_COMPLETED: "order_completed",
  SUPPORT_OPENED: "support_opened",
  SUPPORT_SEND_RESULT: "support_send_result",

  // --- e-mail channel (emitted server-side, from the crons) ---
  EMAIL_SENT: "email_sent",

  // --- performance ---
  WEB_VITAL_ATTRIBUTED: "web_vital_attributed",
} as const;

export type AnalyticsEvent = (typeof ANALYTICS_EVENTS)[keyof typeof ANALYTICS_EVENTS];

/** The only sanctioned way to emit an analytics event from the browser. */
export function captureEvent(
  event: AnalyticsEvent,
  properties?: Record<string, unknown>
): void {
  // PostHog may still be loading: keep the moment it actually happened.
  const at = new Date();
  // Keep older clicks out of the visibility funnel, including tabs left open across deployments.
  const postHogProperties = event === ANALYTICS_EVENTS.ORDER_CTA_CLICKED
    ? { ...properties, form_visibility_tracking: true, source_path: window.location.pathname }
    : properties;
  withPostHog((ph) => ph.capture(event, postHogProperties, { timestamp: at }));
  forwardToAdPlatforms(event, properties ?? {});
}

function num(value: unknown): number | undefined {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

/**
 * The few funnel steps ad platforms optimise on, mirrored to GA4 ecommerce
 * and the ChatGPT Ads pixel. ORDER_COMPLETED carries the order id, which both
 * use to deduplicate (GA4 transaction_id, OpenAI event_id shared with the
 * server-side Conversions API).
 */
export function forwardToAdPlatforms(event: AnalyticsEvent, p: Record<string, unknown>): void {
  try {
    const currency = typeof p.currency === "string" ? p.currency : undefined;
    switch (event) {
      case ANALYTICS_EVENTS.ORDER_FORM_STARTED:
        pixelMeasure("contents_viewed");
        break;
      case ANALYTICS_EVENTS.CHECKOUT_INITIATED: {
        const value = num(p.total_price_local);
        ga4Event("begin_checkout", {
          value,
          currency,
          paymentType: typeof p.payment_method === "string" ? p.payment_method : undefined,
        });
        pixelMeasure("checkout_started", { value, currency });
        break;
      }
      case ANALYTICS_EVENTS.PAYMENT_SUBMITTED:
        ga4Event("add_payment_info", { paymentType: typeof p.payment_method_type === "string" ? p.payment_method_type : "card" });
        break;
      case ANALYTICS_EVENTS.ORDER_COMPLETED: {
        const value = num(p.value);
        const orderId = typeof p.order_id === "string" ? p.order_id : undefined;
        ga4Event("purchase", { value, currency, transactionId: orderId });
        pixelMeasure("order_created", { value, currency, eventId: orderId });
        break;
      }
    }
  } catch {
    // Ad signals must never break the funnel.
  }
}
