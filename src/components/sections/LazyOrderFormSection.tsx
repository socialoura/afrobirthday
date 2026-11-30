"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Loader2 } from "lucide-react";
import { ANALYTICS_EVENTS, captureEvent } from "@/lib/analyticsEvents";

const OrderFormSection = dynamic(() => import("@/components/sections/OrderFormSection"), {
  ssr: false,
  loading: () => <Placeholder />,
});

/**
 * The order form is by far the largest client component on the page (form
 * library, validation, upload and payment logic). Hydrating it with the rest
 * of the page kept slow phones busy for seconds before the hero could paint
 * or respond (TBT ~2.9 s on a 4x-throttled phone, Oct 2026). It now loads as
 * soon as the browser is idle, when the section gets near the viewport, or
 * immediately when someone follows an #order link — whichever comes first.
 */
export default function LazyOrderFormSection({ introduction }: { introduction?: React.ReactNode }) {
  const [load, setLoad] = useState(false);
  const orderRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const url = new URL(window.location.href);
    const paymentReturn = url.searchParams.get("payment_return");
    if (paymentReturn !== "paypal_cancelled" && paymentReturn !== "stripe_canceled" && paymentReturn !== "stripe_failed") return;
    const method = paymentReturn === "paypal_cancelled" ? "paypal" : "stripe";
    captureEvent(paymentReturn === "stripe_failed" ? ANALYTICS_EVENTS.PAYMENT_FAILED : ANALYTICS_EVENTS.PAYMENT_CANCELLED, {
      payment_method_type: method,
      stage: "provider_return",
    });
    url.searchParams.delete("payment_return");
    window.history.replaceState(window.history.state, "", url);
  }, []);

  useEffect(() => {
    if (load) return;
    if (window.location.hash === "#order") {
      setLoad(true);
      return;
    }

    const start = () => setLoad(true);

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) start();
      },
      { rootMargin: "1200px 0px" }
    );
    if (orderRef.current) observer.observe(orderRef.current);

    const onHash = () => {
      if (window.location.hash === "#order") start();
    };
    window.addEventListener("hashchange", onHash);

    const ric =
      (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number })
        .requestIdleCallback;
    const idleId = ric ? ric(start, { timeout: 4000 }) : window.setTimeout(start, 2500);

    return () => {
      observer.disconnect();
      window.removeEventListener("hashchange", onHash);
      const cancel = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
      if (ric && cancel) cancel(idleId);
      else window.clearTimeout(idleId);
    };
  }, [load]);

  // Keep the native fragment target in place while the form loads.
  return (
    <div id="order" ref={orderRef}>
      {load ? <OrderFormSection introduction={introduction} /> : <Placeholder />}
    </div>
  );
}

function Placeholder() {
  return (
    <section
      className="py-24 bg-dark relative min-h-[1400px] flex items-start justify-center"
      aria-busy="true"
    >
      <Loader2 size={28} className="mt-24 animate-spin text-white/40" aria-hidden="true" />
    </section>
  );
}
