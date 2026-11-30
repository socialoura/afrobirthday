"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import {
  Elements,
  CardNumberElement,
  CardExpiryElement,
  CardCvcElement,
  useStripe,
  useElements,
} from "@stripe/react-stripe-js";
import { X, CreditCard, Lock, Loader2, ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";
import Image from "next/image";
import { Link } from "@/i18n/navigation";
import "../app/fusion-payment.css";
import { ANALYTICS_EVENTS, captureEvent, type AnalyticsEvent } from "@/lib/analyticsEvents";

const stripePromise = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
  ? loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY)
  : null;

/**
 * Importing this module already starts the Stripe.js download, since
 * loadStripe runs at module scope. Kept as a named export so the order form can
 * trigger that download ahead of the payment step without rendering anything.
 */
export function preloadStripe() {
  return stripePromise;
}

type StripeMethod = "card" | "alipay";

export type PreparedPayment = {
  clientSecret: string;
  orderId: string;
  amount: number;
  currency: string;
};

type PaymentLock = {
  beginPayment: () => boolean;
  finishPayment: () => void;
};

interface CustomPaymentModalProps {
  isOpen: boolean;
  stepStartedAt: number;
  onClose: () => void;
  clientSecret: string | null;
  getPreparedPayment: () => Promise<PreparedPayment | null>;
  amount: string;
  amountMinor: number;
  productName: string;
  photoPreview: string | null;
  email: string;
  orderId: string | null;
  value: number;
  valueUsd: number;
  currency: string;
  onSuccess: (orderId: string) => void;
  alipayAvailable: boolean;
  successPath: string;
  onPayPal: () => Promise<boolean>;
  onStripeSubmit: (method: StripeMethod) => void;
  setupError: string | null;
  onRetry: () => void;
  paypalError: string | null;
  cardFallbackNotice: boolean;
  walletSlot?: (lock: PaymentLock) => ReactNode;
}

function VisaLogo() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-auto" style={{ color: "#1434CB" }}>
      <path
        fill="currentColor"
        d="M9.112 8.262L5.97 15.758H3.92L2.374 9.775c-.094-.368-.175-.503-.461-.658C1.447 8.864.677 8.627 0 8.479l.046-.217h3.3a.904.904 0 01.894.764l.817 4.338 2.018-5.102zm8.033 5.049c.008-1.979-2.736-2.088-2.717-2.972.006-.269.262-.555.822-.628a3.66 3.66 0 011.913.336l.34-1.59a5.207 5.207 0 00-1.814-.333c-1.917 0-3.266 1.02-3.278 2.479-.012 1.079.963 1.68 1.698 2.04.756.367 1.01.603 1.006.931-.005.504-.602.725-1.16.734-.975.015-1.54-.263-1.992-.473l-.351 1.642c.453.208 1.289.39 2.156.398 2.037 0 3.37-1.006 3.377-2.564m5.061 2.447H24l-1.565-7.496h-1.656a.883.883 0 00-.826.55l-2.909 6.946h2.036l.405-1.12h2.488zm-2.163-2.656l1.02-2.815.588 2.815zm-8.16-4.84l-1.603 7.496H8.34l1.605-7.496z"
      />
    </svg>
  );
}

function MastercardLogo() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-auto">
      <circle cx="9" cy="12" r="7" fill="#EB001B" />
      <circle cx="15" cy="12" r="7" fill="#F79E1B" />
      <path
        fill="#FF5F00"
        d="M12 17.5a7 7 0 010-11 7 7 0 000 11z"
      />
    </svg>
  );
}

function AmexLogo() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-auto" style={{ color: "#2E77BC" }}>
      <rect width="24" height="24" rx="2" fill="currentColor" />
      <text x="12" y="14" textAnchor="middle" fill="white" fontSize="6" fontWeight="bold">
        AMEX
      </text>
    </svg>
  );
}

const cardElementOptions = {
  style: {
    base: {
      fontSize: "16px",
      color: "#142d45",
      fontFamily: "system-ui, -apple-system, sans-serif",
      "::placeholder": {
        color: "#53697e",
      },
    },
    invalid: {
      color: "#9d2727",
    },
  },
};

type PaymentFormProps = Pick<CustomPaymentModalProps,
  "isOpen" | "stepStartedAt" | "clientSecret" | "orderId" | "value" | "valueUsd" | "currency" | "onSuccess" | "successPath" | "onStripeSubmit" | "alipayAvailable" | "getPreparedPayment" | "amountMinor"
> & PaymentLock & { formId: string; processing: boolean; onCardReady: () => void; onCardLoadError: () => void };

function PaymentForm({
  isOpen, stepStartedAt, clientSecret, orderId, value, valueUsd, currency, onSuccess, successPath,
  formId, processing, beginPayment, finishPayment, onStripeSubmit, alipayAvailable, onCardReady, onCardLoadError, getPreparedPayment, amountMinor,
}: PaymentFormProps) {
  const t = useTranslations("PaymentModal");
  const stripe = useStripe();
  const elements = useElements();
  const [error, setError] = useState<string | null>(null);
  const [mountedAt] = useState(() => performance.now());
  const [cardReadyAt, setCardReadyAt] = useState<number | null>(null);
  const reportedMount = useRef(false);
  const reportedReadyFor = useRef<number | null>(null);

  const track = useCallback(
    (event: AnalyticsEvent, fields: Record<string, unknown> = {}) => captureEvent(event, {
      order_id: orderId, value, value_usd: valueUsd, currency, payment_method_type: "card", ...fields,
    }),
    [orderId, value, valueUsd, currency],
  );

  useEffect(() => {
    if (!isOpen) return;
    if (!reportedMount.current) {
      reportedMount.current = true;
      track(ANALYTICS_EVENTS.PAYMENT_FORM_MOUNTED);
    }
    if (cardReadyAt !== null && reportedReadyFor.current !== stepStartedAt) {
      reportedReadyFor.current = stepStartedAt;
      track(ANALYTICS_EVENTS.PAYMENT_ELEMENT_READY, {
        element: "card",
        ms_to_ready: Math.round(cardReadyAt - mountedAt),
        ms_since_payment_step: Math.round(Math.max(performance.now() - stepStartedAt, 0)),
      });
    }
  }, [cardReadyAt, isOpen, mountedAt, stepStartedAt, track]);

  async function confirm(method: StripeMethod) {
    const methodContext = { payment_method_type: method };
    track(ANALYTICS_EVENTS.PAYMENT_CTA_CLICKED, methodContext);
    if (!isOpen || !stripe || !elements || !beginPayment()) {
      track(ANALYTICS_EVENTS.PAYMENT_BLOCKED_NOT_READY, { ...methodContext, reason: "checkout_unavailable" });
      return;
    }
    setError(null);
    onStripeSubmit(method);
    let finished = false;
    try {
      const intent = await getPreparedPayment();
      if (!intent || intent.amount !== amountMinor) {
        track(ANALYTICS_EVENTS.PAYMENT_BLOCKED_NOT_READY, { ...methodContext, reason: intent ? "amount_changed" : "intent_unavailable" });
        setError(t("errors.generic"));
        return;
      }
      track(ANALYTICS_EVENTS.PAYMENT_SUBMITTED, methodContext);
      if (method === "alipay") {
        track(ANALYTICS_EVENTS.PAYMENT_REDIRECT_STARTED, { payment_method_type: "alipay" });
        const redirect = await stripe.confirmAlipayPayment(intent.clientSecret, {
          return_url: new URL(successPath, window.location.origin).href,
        });
        if (redirect.error) {
          track(ANALYTICS_EVENTS.PAYMENT_FAILED, { stage: "confirm", payment_method_type: "alipay", error_code: redirect.error.code });
          setError(redirect.error.message || t("errors.generic"));
        } else {
          finished = true;
        }
        return;
      }

      const card = elements.getElement(CardNumberElement);
      if (!card) {
        track(ANALYTICS_EVENTS.PAYMENT_FAILED, { stage: "validation", error_code: "card_element_missing" });
        setError(t("errors.cardMissing"));
        return;
      }

      const { error: stripeError, paymentIntent } = await stripe.confirmCardPayment(intent.clientSecret, {
        payment_method: { card },
      });
      if (stripeError) {
        track(ANALYTICS_EVENTS.PAYMENT_FAILED, {
          stage: "confirm", error_code: stripeError.code ?? null,
          decline_code: stripeError.decline_code ?? null, error_type: stripeError.type ?? null,
        });
        setError(stripeError.message || t("errors.generic"));
        return;
      }

      if (paymentIntent?.status !== "succeeded") {
        track(ANALYTICS_EVENTS.PAYMENT_INCOMPLETE, { payment_intent_status: paymentIntent?.status ?? null });
        setError(t("errors.generic"));
        return;
      }

      finished = true;
      track(ANALYTICS_EVENTS.PAYMENT_SUCCEEDED, { payment_intent_id: paymentIntent.id });
      await fetch("/api/confirm-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentIntentId: paymentIntent.id, orderId: intent.orderId }),
      }).catch((err) => console.error("Failed to confirm payment:", err));
      onSuccess(intent.orderId);
    } catch {
      track(ANALYTICS_EVENTS.PAYMENT_FAILED, { stage: "confirm", payment_method_type: method, error_code: "unexpected_error" });
      setError(t("errors.generic"));
    } finally {
      if (!finished) finishPayment();
    }
  }

  return (
    <form id={formId} onSubmit={(event) => { event.preventDefault(); void confirm("card"); }}>
      <div className="fusion-payment-card">
          {/* Card Number */}
          <div className="mb-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <label className="text-slate-600 text-sm">{t("cardNumber")}</label>
              <div className="flex items-center gap-1.5" aria-hidden="true">
                <VisaLogo />
                <MastercardLogo />
                <AmexLogo />
              </div>
            </div>
            <div className="bg-white border border-slate-300 rounded-xl px-4 py-3.5 focus-within:border-primary transition-colors">
              <CardNumberElement
                options={cardElementOptions}
                onReady={() => {
                  setCardReadyAt(performance.now());
                  onCardReady();
                }}
                onLoadError={() => {
                  track(ANALYTICS_EVENTS.PAYMENT_FAILED, { stage: "render", error_code: "stripe_element_load_error" });
                  onCardLoadError();
                }}
              />
            </div>
          </div>

          {/* Expiry and CVC */}
          <div className="grid grid-cols-2 gap-4 mb-4">
            <div>
              <label className="block text-slate-600 text-sm mb-2">{t("expiry")}</label>
              <div className="bg-white border border-slate-300 rounded-xl px-4 py-3.5 focus-within:border-primary transition-colors">
                <CardExpiryElement options={cardElementOptions} />
              </div>
            </div>
            <div>
              <label className="block text-slate-600 text-sm mb-2">{t("cvc")}</label>
              <div className="bg-white border border-slate-300 rounded-xl px-4 py-3.5 focus-within:border-primary transition-colors">
                <CardCvcElement options={cardElementOptions} />
              </div>
            </div>
          </div>
      </div>
      {alipayAvailable && clientSecret && (
        <button className="fusion-checkout-alipay" type="button" disabled={processing} onClick={() => void confirm("alipay")}>
          {t("payWithAlipay")}
        </button>
      )}
      {error && <p className="fusion-checkout-error" role="alert">{error}</p>}
    </form>
  );
}

export default function CustomPaymentModal(props: CustomPaymentModalProps) {
  const {
    isOpen, onClose, clientSecret, amount, productName, photoPreview, email,
    onPayPal, setupError, onRetry, paypalError,
    cardFallbackNotice, walletSlot,
  } = props;
  const t = useTranslations("PaymentModal");
  const order = useTranslations("OrderForm");
  const formId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const processingRef = useRef(false);
  const [processing, setProcessing] = useState(false);
  const [stripe, setStripe] = useState<Stripe | null>(null);
  const [cardReady, setCardReady] = useState(false);
  const [cardLoadFailed, setCardLoadFailed] = useState(false);
  const [paypalProcessing, setPayPalProcessing] = useState(false);
  const [paypalCallError, setPaypalCallError] = useState(false);
  const cardUnavailable = cardFallbackNotice || cardLoadFailed;
  const stripeFormReady = !cardUnavailable && cardReady && !setupError;
  const retryStripe = !cardUnavailable && !clientSecret && Boolean(setupError);
  const unavailable = !stripeFormReady && !retryStripe;
  const paypalDescriptionId = `${formId}-paypal-description`;

  const beginPayment = useCallback(() => {
    if (processingRef.current) return false;
    processingRef.current = true;
    setProcessing(true);
    return true;
  }, []);

  const finishPayment = useCallback(() => {
    processingRef.current = false;
    setProcessing(false);
  }, []);

  const requestClose = useCallback(() => {
    if (!processingRef.current) {
      captureEvent(ANALYTICS_EVENTS.PAYMENT_CANCELLED, { order_id: props.orderId, stage: "checkout_closed" });
      onClose();
    }
  }, [onClose, props.orderId]);

  useEffect(() => {
    let active = true;
    stripePromise?.then((stripe) => {
      if (active) setStripe(stripe);
    }).catch(() => {
      // PayPal remains available if Stripe.js cannot load.
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        requestClose();
        return;
      }
      if (event.key !== "Tab" || !panel.current) return;
      const items = Array.from(panel.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), [href], input:not(:disabled), iframe',
      )).filter((item) => item.tabIndex >= 0 && item.getClientRects().length > 0);
      const first = items[0];
      const last = items.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
      else document.getElementById("resume-payment")?.focus({ preventScroll: true });
    };
  }, [isOpen, requestClose]);

  async function startPayPal() {
    const context = { order_id: props.orderId, payment_method_type: "paypal", currency: props.currency };
    captureEvent(ANALYTICS_EVENTS.PAYMENT_CTA_CLICKED, context);
    if (!beginPayment()) {
      captureEvent(ANALYTICS_EVENTS.PAYMENT_BLOCKED_NOT_READY, { ...context, reason: "another_payment_in_progress" });
      return;
    }
    setPayPalProcessing(true);
    setPaypalCallError(false);
    let redirected = false;
    try {
      redirected = await onPayPal();
    } catch {
      captureEvent(ANALYTICS_EVENTS.PAYMENT_FAILED, { ...context, stage: "paypal_start", error_code: "unexpected_error" });
      setPaypalCallError(true);
    } finally {
      if (!redirected) {
        setPayPalProcessing(false);
        finishPayment();
      }
    }
  }

  // Split card fields can mount before we have an intent. Keep the same
  // Elements instance so the final intent never clears typed card details.
  const stripeFields = stripe && !cardUnavailable ? (
    <Elements stripe={stripe}>
      <PaymentForm {...props} formId={formId} processing={processing} onCardReady={() => setCardReady(true)}
        onCardLoadError={() => setCardLoadFailed(true)}
        beginPayment={beginPayment} finishPayment={finishPayment} />
    </Elements>
  ) : null;

  return (
    <div className="fusion-payment-overlay" data-warming={!isOpen || undefined} aria-hidden={!isOpen || undefined} onClick={(event) => {
      if (event.target === event.currentTarget) requestClose();
    }}>
      <div ref={panel} role={isOpen ? "dialog" : undefined} aria-modal={isOpen || undefined} aria-label={t("title")} tabIndex={-1} className="fusion-payment-dialog outline-none">
        <header className="fusion-payment-header">
          <div>
            <p><Lock size={14} aria-hidden="true" />{t("securePayment")}</p>
            <h2>{t("title")}</h2>
          </div>
          <button type="button" onClick={requestClose} disabled={processing} aria-label={t("close")}>
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        <div className="fusion-checkout-body">
          <div className="fusion-payment-recap">
            <Image src={photoPreview || "/fusion/hero-team.webp"} width={55} height={55} alt="" unoptimized />
            <div><strong>{productName}</strong><span className="ph-mask">{email}</span></div>
            <b>{amount}</b>
          </div>
          <div className="fusion-payment-fields">
            <div className="fusion-checkout-express">
              <button className="fusion-checkout-paypal" type="button" aria-describedby={paypalDescriptionId}
                disabled={processing} onClick={() => void startPayPal()}>
                {paypalProcessing ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : <ExternalLink size={17} aria-hidden="true" />}
                {paypalProcessing ? t("processing") : order("submit.paypal")}
              </button>
              <p className="sr-only" id={paypalDescriptionId}>{t("paypalRedirect")}</p>
              {(paypalError || paypalCallError) && <p className="fusion-checkout-error" role="alert">{paypalError || t("errors.generic")}</p>}
            </div>
            {stripe && walletSlot?.({ beginPayment, finishPayment })}
            <section className="fusion-checkout-methods" aria-labelledby={`${formId}-card`}>
              <h3 className="fusion-checkout-card-heading" id={`${formId}-card`}>
                <CreditCard size={19} aria-hidden="true" />{order("payment.card.title")}
              </h3>
              <div className="fusion-checkout-method-body">
                {stripeFields}
                {(!stripeFields || setupError) && (
                  <p className={setupError ? "fusion-checkout-error" : "fusion-checkout-status"} role={setupError ? "alert" : "status"}>
                    {cardUnavailable ? order("payment.cardUnavailable") : setupError || order("payment.preparing")}
                  </p>
                )}
              </div>
            </section>
          </div>
        </div>
        <footer className="fusion-checkout-footer">
          {!cardUnavailable && (
            <button className="fusion-payment-submit" type={stripeFormReady ? "submit" : "button"}
              form={stripeFormReady ? formId : undefined} onClick={retryStripe ? () => {
                const context = { order_id: props.orderId, payment_method_type: "card" };
                captureEvent(ANALYTICS_EVENTS.PAYMENT_CTA_CLICKED, context);
                captureEvent(ANALYTICS_EVENTS.PAYMENT_BLOCKED_NOT_READY, { ...context, reason: "setup_retry" });
                onRetry();
              } : undefined}
              disabled={processing || unavailable}>
              {(processing && !paypalProcessing) || unavailable ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> :
                <Lock size={17} aria-hidden="true" />}
              {processing && !paypalProcessing ? t("processing") : unavailable ? order("payment.preparing")
                : retryStripe ? order("payment.retry") : t("payButton", { amount })}
            </button>
          )}
          <p className="fusion-checkout-terms">
            {order("terms.implicitPrefix")}{" "}
            <Link href="/terms">{order("terms.terms")}</Link>{" "}
            {order("terms.and")}{" "}
            <Link href="/refund">{order("terms.refund")}</Link>
          </p>
        </footer>
      </div>
    </div>
  );
}
