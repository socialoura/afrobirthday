"use client";

import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { Elements, ExpressCheckoutElement, useElements, useStripe } from "@stripe/react-stripe-js";
import type {
  StripeElementLocale,
  StripeExpressCheckoutElementConfirmEvent,
  StripeExpressCheckoutElementReadyEvent,
} from "@stripe/stripe-js";
import { useTranslations } from "next-intl";
import { preloadStripe, type PreparedPayment } from "@/components/CustomPaymentModal";
import { ANALYTICS_EVENTS, captureEvent } from "@/lib/analyticsEvents";

type Props = {
  isOpen: boolean;
  stepStartedAt: number;
  amount: number;
  getPreparedPayment: () => Promise<PreparedPayment | null>;
  orderId: string | null;
  locale: string;
  value: number;
  valueUsd: number;
  currency: string;
  onSuccess: (orderId: string) => void;
  beginPayment: () => boolean;
  finishPayment: () => void;
};

/**
 * Apple Pay / Google Pay buttons for the "wallets" arm of the checkout test
 * (src/lib/checkoutVariant.ts). Wallets only: Link, PayPal and Amazon Pay are
 * switched off so this never turns back into the multi-method Payment Element
 * that hurt conversion. Renders nothing on devices without a wallet.
 */
function WalletButtonsInner({ isOpen, stepStartedAt, amount, getPreparedPayment, orderId, locale, value, valueUsd, currency, onSuccess, beginPayment, finishPayment }: Props) {
  const t = useTranslations("OrderForm");
  const payment = useTranslations("PaymentModal");
  const stripe = useStripe();
  const elements = useElements();
  const [ready, setReady] = useState<{ methods: StripeExpressCheckoutElementReadyEvent["availablePaymentMethods"] }>();
  const methods = ready?.methods;
  const available = Boolean(methods?.applePay || methods?.googlePay);
  const reportedReadyFor = useRef<number | null>(null);
  const clickedMethod = useRef<string | null>(null);
  const openedAmount = useRef(amount);
  const [error, setError] = useState<string | null>(null);

  const track = (event: Parameters<typeof captureEvent>[0], props: Record<string, unknown> = {}) =>
    captureEvent(event, {
      order_id: orderId,
      value,
      value_usd: valueUsd,
      currency,
      checkout_variant: "wallets",
      ...props,
    });

  useEffect(() => {
    if (!isOpen || !ready || reportedReadyFor.current === stepStartedAt) return;
    reportedReadyFor.current = stepStartedAt;
    const wallets = [
      ...(methods?.applePay ? ["apple_pay"] : []),
      ...(methods?.googlePay ? ["google_pay"] : []),
    ];
    const context = {
      order_id: orderId, value, value_usd: valueUsd, currency, checkout_variant: "wallets",
      element: "express_checkout",
      wallets,
      ms_since_payment_step: Math.round(Math.max(performance.now() - stepStartedAt, 0)),
    };
    captureEvent(ANALYTICS_EVENTS.PAYMENT_WALLET_AVAILABILITY_CHECKED, context);
    for (const payment_method_type of wallets) {
      captureEvent(ANALYTICS_EVENTS.PAYMENT_ELEMENT_READY, { ...context, payment_method_type });
    }
  }, [currency, isOpen, methods, orderId, ready, stepStartedAt, value, valueUsd]);

  const onConfirm = async (event: StripeExpressCheckoutElementConfirmEvent) => {
    const method = { payment_method_type: event.expressPaymentType };
    if (!isOpen || !stripe || !elements || !beginPayment()) {
      track(ANALYTICS_EVENTS.PAYMENT_BLOCKED_NOT_READY, { ...method, reason: "checkout_unavailable" });
      event.paymentFailed({ reason: "fail" });
      return;
    }
    setError(null);
    track(ANALYTICS_EVENTS.PAYMENT_SUBMITTED, method);
    let completed = false;

    try {
      const { error: submitError } = await elements.submit();
      if (submitError) {
        track(ANALYTICS_EVENTS.PAYMENT_FAILED, { ...method, stage: "validation", error_code: submitError.code ?? "wallet_submit_failed" });
        event.paymentFailed({ reason: "fail" });
        setError(submitError.message || payment("errors.generic"));
        return;
      }
      const intent = await getPreparedPayment();
      // The wallet sheet may have opened on the displayed estimate. Never
      // confirm an intent for a different amount than the wallet authorized.
      if (!intent || intent.currency !== currency.toLowerCase() || intent.amount !== openedAmount.current) {
        track(ANALYTICS_EVENTS.PAYMENT_BLOCKED_NOT_READY, { ...method, reason: intent ? "amount_or_currency_changed" : "intent_unavailable" });
        event.paymentFailed({ reason: "fail" });
        setError(payment("errors.generic"));
        return;
      }
      const returnUrl = `${window.location.origin}/${locale}/success?orderId=${encodeURIComponent(intent.orderId)}`;
      const { error: stripeError, paymentIntent } = await stripe.confirmPayment({
        elements,
        clientSecret: intent.clientSecret,
        confirmParams: { return_url: returnUrl },
        redirect: "if_required",
      });
      if (stripeError || paymentIntent?.status !== "succeeded") {
        event.paymentFailed({ reason: "fail" });
        track(ANALYTICS_EVENTS.PAYMENT_FAILED, {
          ...method, stage: "confirm", error_code: stripeError?.code ?? null,
          decline_code: stripeError?.decline_code ?? null, payment_intent_status: paymentIntent?.status ?? null,
        });
        setError(stripeError?.message || payment("errors.generic"));
        return;
      }

      completed = true;
      track(ANALYTICS_EVENTS.PAYMENT_SUCCEEDED, { ...method, payment_intent_id: paymentIntent.id });
      await fetch("/api/confirm-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentIntentId: paymentIntent.id, orderId: intent.orderId }),
      }).catch(() => {});
      onSuccess(intent.orderId);
    } catch {
      event.paymentFailed({ reason: "fail" });
      track(ANALYTICS_EVENTS.PAYMENT_FAILED, { ...method, stage: "confirm", error_code: "unexpected_error" });
      setError(payment("errors.generic"));
    } finally {
      if (!completed) finishPayment();
    }
  };

  return (
    <div className={available ? "mb-4" : "h-0 overflow-hidden"}>
      <ExpressCheckoutElement
        onReady={(event) => setReady({ methods: event.availablePaymentMethods })}
        onClick={(event) => {
          openedAmount.current = amount;
          event.resolve();
          clickedMethod.current = event.expressPaymentType;
          track(ANALYTICS_EVENTS.PAYMENT_CTA_CLICKED, { payment_method_type: event.expressPaymentType });
        }}
        onCancel={() => {
          if (!clickedMethod.current) return;
          track(ANALYTICS_EVENTS.PAYMENT_CANCELLED, { payment_method_type: clickedMethod.current, stage: "wallet_closed" });
          clickedMethod.current = null;
        }}
        onConfirm={onConfirm}
        options={{
          paymentMethods: { link: "never", paypal: "never", amazonPay: "never" },
          buttonType: { applePay: "buy", googlePay: "buy" },
          buttonTheme: { applePay: "white", googlePay: "white" },
          buttonHeight: 52,
          layout: { overflow: "never" },
        }}
      />
      {available && (
        <>
          {error && (
            <p className="mt-3 text-sm text-red-400 text-center" role="alert">
              {error}
            </p>
          )}
          <div className="mt-5 flex items-center gap-3 text-xs text-white/50" aria-hidden="true">
            <span className="h-px flex-1 bg-white/10" />
            {t("payment.orCard")}
            <span className="h-px flex-1 bg-white/10" />
          </div>
        </>
      )}
    </div>
  );
}

const STRIPE_LOCALES = new Set(["en", "fr", "es", "de", "it", "pt", "nl", "ar", "zh", "ru"]);

/**
 * An error in an experiment must never take the order form down with it: on
 * failure the buttons simply disappear and the card button remains.
 */
class WalletErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    captureEvent(ANALYTICS_EVENTS.PAYMENT_FAILED, {
      stage: "wallet_render",
      checkout_variant: "wallets",
      error_code: "wallet_render_error",
    });
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export default function WalletButtons(props: Props) {
  const stripePromise = preloadStripe();
  if (!stripePromise || props.amount <= 0) return null;
  return (
    <WalletErrorBoundary>
      <Elements
        key={props.currency}
        stripe={stripePromise}
        options={{
          mode: "payment",
          amount: props.amount,
          currency: props.currency.toLowerCase(),
          paymentMethodTypes: ["card"],
          locale: (STRIPE_LOCALES.has(props.locale) ? props.locale : "auto") as StripeElementLocale,
          appearance: { theme: "stripe" },
        }}
      >
        <WalletButtonsInner {...props} />
      </Elements>
    </WalletErrorBoundary>
  );
}
