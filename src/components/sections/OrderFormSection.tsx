"use client";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useForm, useWatch, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Upload, X, Check, Loader2, Lock, ShieldCheck, Clock, RotateCcw, Sparkles, ArrowLeft, ArrowRight } from "lucide-react";
import { getPostHogOrderContext, withPostHog } from "@/lib/posthogClient";
import { cn, visitorCurrency, type CurrencyCode, PRICES, ORDER_DRAFT_STORAGE_KEY } from "@/lib/utils";
import { useExchangeRates } from "@/lib/useExchangeRates";
import { useLocale, useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import NextImage from "next/image";
import type { ReactNode } from "react";
import { ANALYTICS_EVENTS, captureEvent } from "@/lib/analyticsEvents";
import { getAttributionPayload } from "@/lib/attribution";
import { getGeoCountry, hasAdsConsent } from "@/lib/consent";
import { checkoutVariantFor } from "@/lib/checkoutVariant";
import type { PreparedPayment } from "@/components/CustomPaymentModal";
import { resolveLocalPriceComponent, toStripeMinor, ZERO_DECIMAL_CURRENCIES } from "@/lib/currency";
import { resolveOrderUploads } from "@/lib/orderUploads";
import { clearPhotoDraft, loadPhotoDraft, savePhotoDraft } from "@/lib/photoDraft";
import FormExampleVideo from "@/components/sections/FormExampleVideo";

const CustomPaymentModal = dynamic(() => import("@/components/CustomPaymentModal"), { ssr: false });
const WalletButtons = dynamic(() => import("@/components/WalletButtons"), { ssr: false });

type MusicEmbed = { platform: "youtube" | "spotify" | "soundcloud"; embedUrl: string };

/** Turns a pasted YouTube/Spotify/SoundCloud link into an embeddable preview URL, client-side only. */
function getMusicEmbed(link: string): MusicEmbed | null {
  const trimmed = link.trim();
  if (!trimmed) return null;

  const youtubeMatch = trimmed.match(
    /(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/
  );
  if (youtubeMatch) {
    return { platform: "youtube", embedUrl: `https://www.youtube.com/embed/${youtubeMatch[1]}` };
  }

  const spotifyMatch = trimmed.match(/open\.spotify\.com\/(?:intl-\w+\/)?track\/([A-Za-z0-9]+)/);
  if (spotifyMatch) {
    return { platform: "spotify", embedUrl: `https://open.spotify.com/embed/track/${spotifyMatch[1]}` };
  }

  if (/soundcloud\.com\//.test(trimmed)) {
    return {
      platform: "soundcloud",
      embedUrl: `https://w.soundcloud.com/player/?url=${encodeURIComponent(trimmed)}&auto_play=false&color=%23ff5500&show_teaser=false`,
    };
  }

  return null;
}

const createOrderSchema = (t: ReturnType<typeof useTranslations>) =>
  z.object({
    email: z.string().email(t("errors.emailInvalid")),
    message: z
      .string()
      .min(3, t("errors.messageMin"))
      .max(100, t("errors.messageMax")),
    musicOption: z.enum(["default", "custom"]),
    musicLink: z.string().url().optional().or(z.literal("")),
    deliveryMethod: z.enum(["standard", "express"]),
    danceExtended: z.boolean().default(false),
    // No terms checkbox: acceptance is stated next to the pay button ("By
    // paying, you agree to…"). The mandatory box swallowed pay clicks.
  });

type OrderFormData = z.infer<ReturnType<typeof createOrderSchema>>;

/** What /api/upload accepts without any conversion. */
const DIRECTLY_UPLOADABLE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

function needsTranscode(file: File): boolean {
  return !DIRECTLY_UPLOADABLE_IMAGE_TYPES.includes((file.type || "").toLowerCase());
}

/**
 * Decodes an image file to something drawable on a canvas.
 *
 * createImageBitmap is the fast path but it throws on HEIC in several Safari
 * versions — and HEIC is what an iPhone hands over. <img> uses the OS decoder,
 * which does handle HEIC on iOS, so it is worth a second try before giving up.
 */
async function decodeImage(
  file: File
): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void } | null> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close?.(),
      };
    } catch {
      // Fall through to the <img> decoder.
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "sync";
    img.src = url;
    await img.decode();
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

/**
 * Downscales/re-encodes photos client-side before upload, cutting upload time
 * and storage cost, and converting formats the API won't take (HEIC from
 * iPhones) into JPEG. Preserves EXIF orientation so phone photos don't come
 * out sideways.
 *
 * Returns null meaning "use the original file". For a HEIC that the browser
 * couldn't decode that is still the right answer: the API accepts HEIC as a
 * fallback, and an awkward file beats a lost order.
 */
async function compressImageIfPossible(file: File): Promise<File | null> {
  if (typeof window === "undefined") return null;

  const mustConvert = needsTranscode(file);
  const decoded = await decodeImage(file);
  if (!decoded) return null;

  try {
    const maxDim = 2000;
    const { width, height } = decoded;
    if (!width || !height) return null;

    // A small, already-supported photo is fine as-is. A HEIC never is,
    // however small: it has to be re-encoded whatever its size.
    if (!mustConvert && width <= maxDim && height <= maxDim && file.size <= 1.5 * 1024 * 1024) {
      return null;
    }

    const scale = Math.min(1, maxDim / Math.max(width, height));
    const targetWidth = Math.round(width * scale);
    const targetHeight = Math.round(height * scale);

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.drawImage(decoded.source, 0, 0, targetWidth, targetHeight);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/jpeg", 0.85)
    );
    if (!blob) return null;
    // Keep the bigger JPEG when the source can't be uploaded as-is: size is
    // not the point there, being readable by everyone downstream is.
    if (!mustConvert && blob.size >= file.size) return null;

    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", {
      type: "image/jpeg",
    });
  } catch {
    return null;
  } finally {
    decoded.release();
  }
}

function StepIndicator({
  currentStep,
  labels,
  ariaLabel,
}: {
  currentStep: 1 | 2 | 3;
  labels: [string, string, string];
  ariaLabel: string;
}) {
  return (
    <div className="flex items-start" role="group" aria-label={ariaLabel}>
      {labels.map((label, i) => {
        const step = (i + 1) as 1 | 2 | 3;
        const isComplete = step < currentStep;
        const isActive = step === currentStep;
        return (
          <div key={step} className={cn("flex items-center", step < 3 ? "flex-1" : "")}>
            <div className="flex flex-col items-center gap-2 shrink-0">
              <div
                className={cn(
                  "w-9 h-9 rounded-full flex items-center justify-center font-bold text-sm transition-colors shrink-0",
                  isComplete
                    ? "bg-primary text-white"
                    : isActive
                    ? "bg-primary/15 border-2 border-primary text-primary"
                    : "bg-white/5 border border-white/15 text-white/60"
                )}
                aria-current={isActive ? "step" : undefined}
              >
                {isComplete ? <Check size={16} /> : step}
              </div>
              <span
                className={cn(
                  "text-xs font-medium whitespace-nowrap",
                  isActive || isComplete ? "text-white" : "text-white/60"
                )}
              >
                {label}
              </span>
            </div>
            {step < 3 && (
              <div
                className={cn(
                  "flex-1 h-0.5 mx-2 mb-5",
                  isComplete ? "bg-primary" : "bg-white/10"
                )}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * The message length counter, on its own: watching the message in the form
 * re-rendered all of it on every keystroke, ~240 ms per key on a phone
 * (PostHog INP attribution, #order-message, Oct 2026).
 */
function MessageCounter({ control }: { control: Control<OrderFormData> }) {
  const length = (useWatch({ control, name: "message" }) ?? "").length;
  return (
    <div className={cn("text-sm", length > 90 ? "text-red-400" : "text-white/70")}>
      {length}/100
    </div>
  );
}

/** Above this, an upload skips the Vercel function (4.5 MB body limit). */
const DIRECT_UPLOAD_THRESHOLD = 4 * 1024 * 1024;

/** Analytics amounts: floating-point totals arrived as 29.979999999999997. */
function toCents(value: number): number {
  return Math.round(value * 100) / 100;
}

export default function OrderFormSection({ introduction }: { introduction?: ReactNode }) {
  const t = useTranslations("OrderForm");
  const tHero = useTranslations("Hero");
  const tPayment = useTranslations("PaymentModal");
  const activeLocale = useLocale();
  const orderSchema = useMemo(() => createOrderSchema(t), [t]);

  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [alipayAvailable, setAlipayAvailable] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  // Compressing a 12 MP / HEIC photo takes seconds on a phone; without a
  // visible state the customer clicked Continue and got "please upload a photo".
  const [photoProcessing, setPhotoProcessing] = useState(false);
  // The photo came back from the IndexedDB draft after a reload (see photoDraft).
  const [photoRestored, setPhotoRestored] = useState(false);
  // Card payment could not be set up (Stripe.js blocked or our API
  // unreachable): the form switched to PayPal on its own and says so.
  const [cardFallbackNotice, setCardFallbackNotice] = useState(false);
  const [musicError, setMusicError] = useState<string | null>(null);
  const [paypalError, setPaypalError] = useState<string | null>(null);
  const [musicFile, setMusicFile] = useState<File | null>(null);
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3>(1);
  const paymentStepStartedAt = useRef(0);
  // react-hook-form + zodResolver can populate a field's error the instant
  // it first mounts (e.g. the terms checkbox has no defaultValue), before
  // the user ever tried to submit. Only surface validation errors after a
  // genuine submit attempt so nothing looks broken on arrival at step 3.
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const [preparedPayment, setPreparedPayment] = useState<PreparedPayment | null>(null);
  const [isPaymentOpen, setIsPaymentOpen] = useState(false);
  const [currentOrderId, setCurrentOrderId] = useState<string | null>(null);
  const [isPreparingPayment, setIsPreparingPayment] = useState(false);
  const [paymentSetupError, setPaymentSetupError] = useState<string | null>(null);
  const [localCurrency, setLocalCurrency] = useState<CurrencyCode>("USD");
  const [browserLocale, setBrowserLocale] = useState("en-US");
  const [pricing, setPricing] = useState<{ base: number; customSong: number; expressDelivery: number; danceExtended: number }>(() => ({
    base: PRICES.base,
    customSong: PRICES.customSong,
    expressDelivery: PRICES.expressDelivery,
    danceExtended: PRICES.danceExtended,
  }));
  const [priceOverrides, setPriceOverrides] = useState<
    Partial<Record<CurrencyCode, Partial<{ base: number; customSong: number; expressDelivery: number; danceExtended: number }>>>
  >({});
  const [promoEnabled, setPromoEnabled] = useState(false);
  const [priceTest, setPriceTest] = useState<{ id: string; startedAt: string; controlCurrencies: string[] } | null>(null);
  const [promoInput, setPromoInput] = useState("");
  const [appliedPromo, setAppliedPromo] = useState<{
    code: string;
    discountType: "percentage" | "fixed";
    discountValue: number;
  } | null>(null);
  const [promoChecking, setPromoChecking] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);
  const { rates, fetchedAt, loading: ratesLoading } = useExchangeRates();

  useEffect(() => {
    const nextLocale = navigator.language || "en-US";
    setBrowserLocale(nextLocale);
    setLocalCurrency(visitorCurrency(getGeoCountry(), nextLocale));
  }, []);

  useEffect(() => {
    let isMounted = true;

    const loadPricing = async () => {
      try {
        const res = await fetch("/api/pricing", { method: "GET" });
        if (!res.ok) return;
        const data = (await res.json()) as Partial<{
          base: number;
          customSong: number;
          expressDelivery: number;
          danceExtended: number;
          overrides: Partial<Record<CurrencyCode, Partial<{ base: number; customSong: number; expressDelivery: number; danceExtended: number }>>>;
          promoEnabled: boolean;
          priceTest: { id: string; startedAt: string; controlCurrencies: string[] } | null;
        }>;

        if (!isMounted) return;

        setPromoEnabled(data.promoEnabled === true);
        setPriceTest(data.priceTest ?? null);

        setPricing((prev) => ({
          base: typeof data.base === "number" && Number.isFinite(data.base) ? data.base : prev.base,
          customSong:
            typeof data.customSong === "number" && Number.isFinite(data.customSong)
              ? data.customSong
              : prev.customSong,
          expressDelivery:
            typeof data.expressDelivery === "number" && Number.isFinite(data.expressDelivery)
              ? data.expressDelivery
              : prev.expressDelivery,
          danceExtended:
            typeof data.danceExtended === "number" && Number.isFinite(data.danceExtended)
              ? data.danceExtended
              : prev.danceExtended,
        }));

        if (data.overrides && typeof data.overrides === "object") {
          setPriceOverrides(data.overrides);
        }
      } catch {
        // ignore
      }
    };

    loadPricing();

    return () => {
      isMounted = false;
    };
  }, []);

  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    getValues,
    setError,
    clearErrors,
    formState: { errors },
  } = useForm<OrderFormData>({
    resolver: zodResolver(orderSchema),
    defaultValues: {
      musicOption: "default",
      deliveryMethod: "standard",
      danceExtended: false,
    },
  });

  // react-hook-form + zodResolver can populate an error for a field the
  // instant it first mounts (e.g. the terms checkbox, since it has no
  // defaultValue) even though the user hasn't interacted with it yet or
  // tried to submit. Clear that premature error each time step 3 mounts —
  // a real submit attempt without checking it will correctly re-flag it.
  const musicOption = watch("musicOption");
  const musicLinkValue = watch("musicLink");
  const musicEmbed = useMemo(() => getMusicEmbed(musicLinkValue ?? ""), [musicLinkValue]);
  const deliveryMethod = watch("deliveryMethod");
  const danceExtended = watch("danceExtended");

  // Restore an in-progress draft (email/message/options — never the photo
  // file itself, which can't be persisted) so an accidental refresh doesn't
  // wipe out what the customer already typed.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(ORDER_DRAFT_STORAGE_KEY);
      if (!raw) return;
      const draft = JSON.parse(raw) as Partial<OrderFormData>;
      // Only restore what the customer typed (safe to bring back silently).
      // Never restore paid toggles (custom song, express delivery, dance
      // extended) or the payment method — those must always be an active
      // choice on the current visit, not silently re-applied from a stale
      // draft, or someone could be charged for options they forgot about.
      if (draft.email) setValue("email", draft.email);
      if (draft.message) setValue("message", draft.message);
      if (draft.musicLink) setValue("musicLink", draft.musicLink);
    } catch {
      // ignore malformed/unavailable storage
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist the draft on every change (debounced by the browser's own event
  // loop via react-hook-form's watch subscription — cheap, no extra timers).
  useEffect(() => {
    const subscription = watch((values) => {
      try {
        localStorage.setItem(ORDER_DRAFT_STORAGE_KEY, JSON.stringify(values));
      } catch {
        // ignore (e.g. storage disabled/full)
      }
    });
    return () => subscription.unsubscribe();
  }, [watch]);

  const hasViewedOrderRef = useRef(false);
  useEffect(() => {
    if (currentStep !== 1 || hasViewedOrderRef.current) return;
    const message = document.getElementById("order-message");
    if (!message) return;

    // Measure the first editable field, below the heading and examples.
    const observer = new IntersectionObserver(([entry]) => {
      if (hasViewedOrderRef.current || document.hidden || !entry || entry.intersectionRatio < 0.5) return;
      hasViewedOrderRef.current = true;
      observer.disconnect();
      captureEvent(ANALYTICS_EVENTS.ORDER_FORM_VIEWED, { locale: activeLocale });
    }, { threshold: 0.5 });

    const observeWhenVisible = () => {
      observer.unobserve(message);
      if (!document.hidden && !hasViewedOrderRef.current) observer.observe(message);
    };
    observeWhenVisible();
    document.addEventListener("visibilitychange", observeWhenVisible);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", observeWhenVisible);
    };
  }, [activeLocale, currentStep]);

  const hasStartedOrderRef = useRef(false);
  const trackOrderStarted = useCallback(() => {
    if (hasStartedOrderRef.current) return;
    hasStartedOrderRef.current = true;
    captureEvent(ANALYTICS_EVENTS.ORDER_FORM_STARTED);
  }, []);

  // Cached across setup attempts so returning to step 3 (or a retry) doesn't
  // re-upload files that are already sitting in storage from a prior attempt.
  const photoUrlRef = useRef<string | null>(null);
  const musicFileUrlRef = useRef<string | null>(null);
  const photoUploadRef = useRef<Promise<string> | null>(null);
  const musicUploadRef = useRef<Promise<string> | null>(null);
  const photoUploadSeqRef = useRef(0);
  const musicUploadSeqRef = useRef(0);
  // One order row per customer, not per attempt. Minting a fresh id each time
  // step 3 was reached meant switching from card to PayPal, or stepping back to
  // change an option, left a duplicate pending order behind — 38% of all
  // pending orders were such duplicates. The id is reused until a payment
  // actually completes.
  const orderIdRef = useRef<string | null>(null);
  const sessionOrderId = () => (orderIdRef.current ??= crypto.randomUUID());

  const paymentSetupInFlightRef = useRef<Promise<PreparedPayment | null> | null>(null);
  const preparedPaymentRef = useRef<PreparedPayment | null>(null);
  const paypalSetupRef = useRef(false);

  const isFirstMusicOptionRender = useRef(true);
  useEffect(() => {
    if (isFirstMusicOptionRender.current) {
      isFirstMusicOptionRender.current = false;
      return;
    }
    if (musicOption === "custom") {
      captureEvent(ANALYTICS_EVENTS.MUSIC_SELECTED, { music_option: "custom" });
    }
  }, [musicOption]);

  const totalPrice =
    pricing.base +
    (musicOption === "custom" ? pricing.customSong : 0) +
    (deliveryMethod === "express" ? pricing.expressDelivery : 0) +
    (danceExtended ? pricing.danceExtended : 0);

  // Use the same local component prices as Stripe and PayPal.
  const localComponent = useMemo(() => {
    const override = priceOverrides[localCurrency];
    const rate = localCurrency === "USD" ? 1 : rates[localCurrency] ?? 1;
    return (key: "base" | "customSong" | "expressDelivery" | "danceExtended") => {
      return resolveLocalPriceComponent({
        component: key,
        usdPrice: pricing[key],
        currency: localCurrency,
        rate,
        override: override?.[key],
      });
    };
  }, [priceOverrides, localCurrency, rates, pricing]);

  const localTotal =
    localComponent("base") +
    (musicOption === "custom" ? localComponent("customSong") : 0) +
    (deliveryMethod === "express" ? localComponent("expressDelivery") : 0) +
    (danceExtended ? localComponent("danceExtended") : 0);

  // Client-side estimate only, for display — the server always re-validates
  // the code and recomputes the discounted charge from scratch.
  const discountLocal = useMemo(() => {
    if (!appliedPromo) return 0;
    const rate = localCurrency === "USD" ? 1 : rates[localCurrency] ?? 1;
    const raw =
      appliedPromo.discountType === "percentage"
        ? localTotal * (appliedPromo.discountValue / 100)
        : appliedPromo.discountValue * rate;
    return Math.min(localTotal, Math.max(0, raw));
  }, [appliedPromo, localTotal, localCurrency, rates]);

  const finalTotal = Math.max(0, localTotal - discountLocal);

  // Every analytics event carries this alongside the local amount. Without it,
  // summing purchase value in PostHog adds dollars to pounds to Australian
  // dollars, because a currency override means the local figure is not a
  // conversion of the USD price.
  const finalTotalUsd = useMemo(() => {
    const rate = localCurrency === "USD" ? 1 : rates[localCurrency] ?? 1;
    if (!Number.isFinite(rate) || rate <= 0) return Math.round(finalTotal * 100) / 100;
    return Math.round((finalTotal / rate) * 100) / 100;
  }, [finalTotal, localCurrency, rates]);

  // Every event from here on carries the price the visitor was shown and the
  // arm of the price test they fall in, so any PostHog chart can be split by
  // it. Super properties rather than a field on each capture: an event added
  // later inherits them without anyone having to remember.
  const shownBase = Math.round(localComponent("base") * 100) / 100;
  useEffect(() => {
    const superProperties = {
      price_currency: localCurrency,
      price_base_local: shownBase,
      price_test: priceTest?.id ?? null,
      price_group: priceTest
        ? priceTest.controlCurrencies.includes(localCurrency)
          ? "control"
          : "test"
        : null,
    };
    withPostHog((ph) => ph.register(superProperties));
  }, [localCurrency, shownBase, priceTest]);

  // True when at least one component of the displayed total is auto-converted
  // (no manual override) — i.e. the live exchange rate actually applies.
  const usesLiveRate = useMemo(() => {
    if (localCurrency === "USD" || localCurrency === "EUR") return false;
    const override = priceOverrides[localCurrency];
    const overridden = (key: "base" | "customSong" | "expressDelivery" | "danceExtended") =>
      typeof override?.[key] === "number";
    if (!overridden("base")) return true;
    if (musicOption === "custom" && !overridden("customSong")) return true;
    if (deliveryMethod === "express" && !overridden("expressDelivery")) return true;
    if (danceExtended && !overridden("danceExtended")) return true;
    return false;
  }, [priceOverrides, localCurrency, musicOption, deliveryMethod, danceExtended]);

  const formatMoney = useMemo(() => {
    return (value: number) =>
      new Intl.NumberFormat(localCurrency === "USD" ? "en-US" : browserLocale, {
        style: "currency",
        currency: localCurrency,
        maximumFractionDigits: 2,
      }).format(value);
  }, [browserLocale, localCurrency]);

  const ratesNote = useMemo(() => {
    if (localCurrency === "USD") return null;
    if (ratesLoading) return t("rates.updating");
    if (!fetchedAt) return t("rates.unavailable");
    const dt = new Date(fetchedAt);
    if (Number.isNaN(dt.getTime())) return t("rates.recent");
    return t("rates.updatedAt", {
      time: dt.toLocaleString(browserLocale, {
        hour: "2-digit",
        minute: "2-digit",
      }),
    });
  }, [browserLocale, fetchedAt, localCurrency, ratesLoading]);

  const handleApplyPromo = useCallback(async () => {
    const code = promoInput.trim();
    if (!code) return;

    setPromoChecking(true);
    setPromoError(null);

    try {
      const res = await fetch("/api/validate-promo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = (await res.json()) as {
        valid: boolean;
        code?: string;
        discountType?: "percentage" | "fixed";
        discountValue?: number;
      };

      if (data.valid && data.code && data.discountType && typeof data.discountValue === "number") {
        setAppliedPromo({ code: data.code, discountType: data.discountType, discountValue: data.discountValue });
        captureEvent(ANALYTICS_EVENTS.PROMO_CODE_APPLIED, { code: data.code });
      } else {
        setAppliedPromo(null);
        setPromoError(t("promo.invalid"));
      }
    } catch {
      setAppliedPromo(null);
      setPromoError(t("promo.invalid"));
    } finally {
      setPromoChecking(false);
    }
  }, [promoInput, t]);

  // E-mails (cross-sell, annual reminder, referral) link to /?promo=CODE#order.
  // The promo field is hidden on the site, so the code is applied from the URL;
  // it then goes through the same validation as a typed code.
  const autoPromoRef = useRef<string | null>(null);
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("promo")?.trim().slice(0, 40);
    if (code) {
      autoPromoRef.current = code;
      setPromoInput(code);
    }
  }, []);
  useEffect(() => {
    if (autoPromoRef.current && promoInput === autoPromoRef.current) {
      autoPromoRef.current = null;
      handleApplyPromo();
    }
  }, [promoInput, handleApplyPromo]);

  const handleRemovePromo = useCallback(() => {
    setAppliedPromo(null);
    setPromoInput("");
    setPromoError(null);
  }, []);

  const handlePhotoDrop = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith("image/")) {
      handlePhotoSelect(file);
    }
  }, []);

  const uploadToStorage = useCallback(async (file: File, folder: string) => {
    // Vercel caps a function request body at 4.5 MB: songs (and the rare big
    // photo) go straight to the media host with a signed URL instead.
    if (folder === "orders/music" || file.size > DIRECT_UPLOAD_THRESHOLD) {
      const signRes = await fetch("/api/upload/signed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder, size: file.size, type: file.type, name: file.name }),
      });
      const signed = (await signRes.json().catch(() => null)) as
        | { uploadUrl?: string; url?: string; error?: string }
        | null;
      if (!signRes.ok || !signed?.uploadUrl || !signed.url) {
        throw new Error(
          `Upload failed (${folder}) [${signRes.status}${signed?.error ? ` ${signed.error}` : ""}]`
        );
      }
      const put = await fetch(signed.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!put.ok) throw new Error(`Upload failed (${folder}) [direct ${put.status}]`);
      return signed.url;
    }

    const form = new FormData();
    form.append("file", file);
    form.append("folder", folder);
    const res = await fetch("/api/upload", { method: "POST", body: form });
    if (!res.ok) {
      // The bare "Upload failed (folder)" this used to throw was the only
      // thing photo_upload_failed carried, which made a 415 on iPhone photos
      // indistinguishable from a rate limit or a storage outage.
      const detail = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(
        `Upload failed (${folder}) [${res.status}${detail?.error ? ` ${detail.error}` : ""}]`
      );
    }
    const { url } = (await res.json()) as { url?: string };
    if (!url) throw new Error(`Missing upload URL (${folder})`);
    return url;
  }, []);

  // Uploading at step 3 put the whole file transfer between the customer and
  // the payment form — several seconds on a phone uplink. Start it the moment
  // the file is picked instead: by the time they reach step 3 it is usually
  // already done, and setupCardPayment just awaits the promise.
  const beginPhotoUpload = useCallback(
    (file: File) => {
      const seq = ++photoUploadSeqRef.current;
      const upload = uploadToStorage(file, "orders/photos").then((url) => {
        // A newer photo may have been picked while this was in flight.
        if (photoUploadSeqRef.current === seq) photoUrlRef.current = url;
        return url;
      });
      upload.catch((err) => {
        if (photoUploadSeqRef.current !== seq) return;
        photoUploadRef.current = null;
        // The preview comes from a local FileReader, so it shows even when the
        // upload failed. Saying nothing here meant the customer only found out
        // at the payment step, as a generic payment error.
        setPhotoError(t("errors.photoUploadFailed"));
        captureEvent(ANALYTICS_EVENTS.PHOTO_UPLOAD_FAILED, {
          http_status: err instanceof Error ? Number(err.message.match(/\[(\d{3})\b/)?.[1]) || undefined : undefined,
          file_size_kb: Math.round(file.size / 1024),
          file_type: file.type || "(none)",
        });
      });
      photoUploadRef.current = upload;
    },
    [uploadToStorage, t]
  );

  const beginMusicUpload = useCallback(
    (file: File) => {
      const seq = ++musicUploadSeqRef.current;
      const upload = uploadToStorage(file, "orders/music").then((url) => {
        if (musicUploadSeqRef.current === seq) musicFileUrlRef.current = url;
        return url;
      });
      upload.catch(() => {
        if (musicUploadSeqRef.current !== seq) return;
        musicUploadRef.current = null;
        setMusicError(t("errors.musicUploadFailed"));
      });
      musicUploadRef.current = upload;
    },
    [uploadToStorage, t]
  );

  // Both payment methods need the same uploaded assets. Uploads start as soon
  // as a file is selected, so reaching the payment CTA should await and reuse
  // that work instead of sending the same photo/music a second time. A failed
  // background transfer gets one fresh attempt here.
  const resolveUploadedFiles = useCallback(async () => {
    if (!photo) throw new Error("Missing photo");

    const { photoUrl, musicFileUrl } = await resolveOrderUploads({
      photo,
      musicFile,
      photoUrl: photoUrlRef.current,
      musicFileUrl: musicFileUrlRef.current,
      photoUpload: photoUploadRef.current,
      musicUpload: musicUploadRef.current,
      upload: uploadToStorage,
    });

    photoUrlRef.current = photoUrl;
    if (musicFileUrl) musicFileUrlRef.current = musicFileUrl;

    return { photoUrl, musicFileUrl };
  }, [musicFile, photo, uploadToStorage]);

  // Stripe.js is a ~1 MB script and the payment modal is a lazy chunk, both of
  // which used to start downloading only once the client secret arrived. Warm
  // them as soon as the customer commits to an order.
  const preloadPaymentAssets = useCallback(() => {
    import("@/components/CustomPaymentModal")
      .then((mod) => mod.preloadStripe())
      .catch(() => {});
  }, []);

  const handlePhotoSelect = async (file: File, options: { restored?: boolean } = {}) => {
    // A photo brought back from the draft is not a new action by the customer.
    if (!options.restored) trackOrderStarted();
    setPhotoRestored(Boolean(options.restored));
    // Decoding is what costs time and memory on a phone, so keep an outer
    // bound on what is worth attempting at all. Between this and the 5 MB
    // limit sits the range compression can rescue.
    if (file.size > 25 * 1024 * 1024) {
      setPhotoError(t("alerts.photoTooLarge"));
      return;
    }

    // Compress first, then check the size. Checking the source file turned
    // away photos that compression would have brought well under the limit —
    // and a modern phone camera clears 5 MB without trying.
    setPhotoError(null);
    setPhotoProcessing(true);
    let finalFile: File;
    try {
      const compressed = await compressImageIfPossible(file);
      finalFile = compressed ?? file;
    } finally {
      setPhotoProcessing(false);
    }

    if (finalFile.size > 5 * 1024 * 1024) {
      setPhotoError(t("alerts.photoTooLarge"));
      return;
    }

    setPhoto(finalFile);
    setPhotoError(null);
    photoUrlRef.current = null;
    setPreparedPayment(null);
    preparedPaymentRef.current = null;
    if (!options.restored) {
      // A restored photo is uploaded only if the customer goes on to pay
      // (resolveUploadedFiles uploads what was not uploaded yet): restoring
      // happens on every page load while a draft exists.
      beginPhotoUpload(finalFile);
      preloadPaymentAssets();
      savePhotoDraft(finalFile);
      captureEvent(ANALYTICS_EVENTS.PHOTO_SELECTED, { file_size_kb: Math.round(finalFile.size / 1024) });
    }
    const reader = new FileReader();
    reader.onload = (e) => setPhotoPreview(e.target?.result as string);
    reader.readAsDataURL(finalFile);
  };

  // Bring back a photo picked before a reload. Android discards the tab
  // while the gallery is open or after an app switch (session replays, Nov
  // 2026), and having to pick the photo again is where some customers left.
  const photoRestoreTriedRef = useRef(false);
  useEffect(() => {
    if (photoRestoreTriedRef.current) return;
    photoRestoreTriedRef.current = true;
    loadPhotoDraft().then((file) => {
      if (file && !photoUploadRef.current && !photoUrlRef.current) {
        handlePhotoSelect(file, { restored: true });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scrollToOrderTop = () => {
    document.getElementById("order")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // A failed "Continue" used to leave the error above the screen: one
  // customer pressed it seven times, retyping a valid e-mail, while the real
  // problem was the missing photo higher up (session replay, Nov 2026).
  const revealField = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const focusable = el.matches("input, textarea, button")
      ? el
      : el.querySelector<HTMLElement>("input, textarea, button");
    // preventScroll: the smooth scroll above is already on its way.
    focusable?.focus({ preventScroll: true });
  };

  // Manual field-scoped validation (not RHF's trigger()) — with a zod
  // resolver, trigger() re-runs the whole schema and can populate errors for
  // fields on OTHER steps (e.g. termsAccepted) before the user ever sees them.
  const goToStep2 = () => {
    if (photoProcessing) return;
    const invalidFields: string[] = [];

    // Checked in the order the fields appear (message, e-mail, photo) so the
    // first failure is the one scrolled to.
    let firstInvalid: string | null = null;

    clearErrors(["message", "email"]);
    const messageValue = getValues("message") ?? "";
    if (messageValue.trim().length < 3) {
      setError("message", { type: "manual", message: t("errors.messageMin") });
      invalidFields.push("message");
      firstInvalid ??= "order-message";
    } else if (messageValue.length > 100) {
      setError("message", { type: "manual", message: t("errors.messageMax") });
      invalidFields.push("message");
      firstInvalid ??= "order-message";
    }
    // Trimmed: a trailing space from the phone keyboard's autocomplete made a
    // valid address fail, and the server trims it anyway.
    const emailValue = (getValues("email") ?? "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) {
      setError("email", { type: "manual", message: t("errors.emailInvalid") });
      invalidFields.push("email");
      firstInvalid ??= "order-email";
    } else if (emailValue !== getValues("email")) {
      setValue("email", emailValue);
    }

    if (!photo) {
      setPhotoError(t("alerts.photoMissing"));
      invalidFields.push("photo");
      firstInvalid ??= "order-photo";
    } else {
      setPhotoError(null);
    }

    if (invalidFields.length) {
      captureEvent(ANALYTICS_EVENTS.ORDER_FORM_VALIDATION_FAILED, { step: 1, fields: invalidFields });
      if (firstInvalid) revealField(firstInvalid);
      return;
    }
    // A photo restored from the draft has not been uploaded yet: start now,
    // so it is ready by the payment step like a freshly picked one.
    if (photo && !photoUploadRef.current && !photoUrlRef.current) {
      beginPhotoUpload(photo);
      preloadPaymentAssets();
    }
    captureEvent(ANALYTICS_EVENTS.ORDER_FORM_STEP_COMPLETED, { step: 1 });
    setCurrentStep(2);
    scrollToOrderTop();
  };

  const goToStep3 = () => {
    clearErrors(["musicLink"]);
    const linkValue = (getValues("musicLink") ?? "").trim();
    if (linkValue) {
      try {
        new URL(linkValue);
      } catch {
        setError("musicLink", { type: "manual", message: t("errors.musicLinkInvalid") });
        captureEvent(ANALYTICS_EVENTS.ORDER_FORM_VALIDATION_FAILED, { step: 2, fields: ["music_link"], reason: "invalid_url" });
        revealField("order-music-link");
        return;
      }
    }
    // "My own song" is a paid extra: without a link or a file there is nothing
    // to dance to, and the server now rejects the order.
    if (musicOption === "custom" && !linkValue && !musicFile) {
      setError("musicLink", { type: "manual", message: t("errors.musicRequired") });
      captureEvent(ANALYTICS_EVENTS.ORDER_FORM_VALIDATION_FAILED, { step: 2, fields: ["music"], reason: "required" });
      revealField("order-music-link");
      return;
    }
    captureEvent(ANALYTICS_EVENTS.ORDER_FORM_STEP_COMPLETED, { step: 2 });
    // The true denominator for the payment step. checkout_initiated can't play
    // that role: on the card path it only fires once the PaymentIntent exists,
    // so everyone lost during the upload + round trip is invisible to it.
    paymentStepStartedAt.current = performance.now();
    const orderId = sessionOrderId();
    captureEvent(ANALYTICS_EVENTS.PAYMENT_STEP_VIEWED, {
      order_id: orderId,
      checkout_variant: checkoutVariantFor(orderId),
      music_option: musicOption,
      delivery_method: deliveryMethod,
      total_price: totalPrice,
      total_price_local: toCents(finalTotal),
      total_price_usd: toCents(finalTotalUsd),
      currency: localCurrency,
    });
    setCurrentStep(3);
    setIsPaymentOpen(true);
    scrollToOrderTop();
  };

  const goBack = () => {
    setCurrentStep((step) => {
      if (step === 3) {
        // Leaving the payment step — any price-affecting choice below (music,
        // delivery, dance extended, promo) can change on step 1/2, so force a
        // fresh PaymentIntent next time step 3 is reached. orderIdRef is
        // deliberately kept: it is the same order at a new price, and minting a
        // new id here is what left duplicate rows behind.
        setPreparedPayment(null);
        preparedPaymentRef.current = null;
        setCurrentOrderId(null);
        setPaymentSetupError(null);
      }
      return step > 1 ? ((step - 1) as 1 | 2) : step;
    });
    scrollToOrderTop();
  };

  const redirectToPayPal = async (data: OrderFormData): Promise<boolean> => {
    const orderId = sessionOrderId();
    if (!photo) {
      captureEvent(ANALYTICS_EVENTS.PAYMENT_BLOCKED_NOT_READY, { order_id: orderId, payment_method_type: "paypal", reason: "photo_missing" });
      setPhotoError(t("alerts.photoMissing"));
      setCurrentStep(1);
      setIsPaymentOpen(false);
      return false;
    }
    setPaypalError(null);

    captureEvent(ANALYTICS_EVENTS.CHECKOUT_INITIATED, {
      order_id: orderId,
      payment_method: "paypal",
      music_option: musicOption,
      delivery_method: deliveryMethod,
      total_price: totalPrice,
      total_price_local: toCents(finalTotal),
      total_price_usd: toCents(finalTotalUsd),
      currency: localCurrency,
      ...(appliedPromo ? { promo_code: appliedPromo.code } : {}),
    });
    captureEvent(ANALYTICS_EVENTS.PAYMENT_SUBMITTED, { order_id: orderId, payment_method_type: "paypal", currency: localCurrency });

    let stage = "upload";
    let status: number | undefined;
    try {
      setCurrentOrderId(orderId);
      const { photoUrl, musicFileUrl } = await resolveUploadedFiles();

      stage = "create_order";
      const response = await fetch("/api/paypal/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId,
          ...data,
          paymentMethod: "paypal",
          photoUrl,
          musicFileUrl,
          totalPrice,
          hasCustomSong: musicOption === "custom",
          isExpress: deliveryMethod === "express",
          promoCode: appliedPromo?.code,
          // The server validates this code, calculates the authoritative local
          // amount and falls back to USD if PayPal does not support it.
          currency: localCurrency,
          attribution: getAttributionPayload(),
          posthog: getPostHogOrderContext(),
          locale: activeLocale,
          adsConsent: hasAdsConsent(),
          checkoutVariant: checkoutVariantFor(orderId),
        }),
      });
      status = response.status;

      if (!response.ok) {
        const err = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error ?? "PayPal checkout failed");
      }

      const payload = (await response.json()) as { url?: string };
      stage = "approval_url";
      if (!payload.url) throw new Error("PayPal approval URL missing");
      captureEvent(ANALYTICS_EVENTS.PAYMENT_REDIRECT_STARTED, {
        payment_method: "paypal",
        provider: "paypal",
        order_id: orderId,
        total_price: totalPrice,
        total_price_local: toCents(finalTotal),
        total_price_usd: toCents(finalTotalUsd),
        currency: localCurrency,
      });
      window.location.href = payload.url;
      return true;
    } catch (error) {
      console.error("Checkout error:", error);
      captureEvent(ANALYTICS_EVENTS.PAYMENT_SETUP_FAILED, {
        payment_method: "paypal",
        order_id: orderId,
        stage,
        http_status: status,
        total_price: totalPrice,
        total_price_local: toCents(finalTotal),
        total_price_usd: toCents(finalTotalUsd),
        currency: localCurrency,
      });
      setPaypalError(t("alerts.genericError"));
      return false;
    }
  };

  const submitPayPal = async () => {
    paypalSetupRef.current = true;
    let redirected = false;
    try {
      // Each provider updates the same order. Wait for any Stripe setup to finish.
      await paymentSetupInFlightRef.current;
      await handleSubmit(async (data) => {
        redirected = await redirectToPayPal(data);
      }, () => {
        captureEvent(ANALYTICS_EVENTS.PAYMENT_BLOCKED_NOT_READY, {
          order_id: orderIdRef.current, payment_method_type: "paypal", reason: "form_invalid",
        });
        setHasAttemptedSubmit(true);
        setPaypalError(t("alerts.genericError"));
      })();
      return redirected;
    } finally {
      if (!redirected) paypalSetupRef.current = false;
    }
  };

  const setupCardPayment = useCallback(() => {
    if (paymentSetupInFlightRef.current) return paymentSetupInFlightRef.current;
    if (!photo || paypalSetupRef.current) return Promise.resolve(null);
    setIsPreparingPayment(true);
    setPaymentSetupError(null);

    paymentSetupInFlightRef.current = (async () => {
      const orderId = sessionOrderId();
      let stage = "upload";
      let status: number | undefined;
      try {
        const { photoUrl, musicFileUrl } = await resolveUploadedFiles();
        // Read at call time, not watched: a watch here re-rendered the whole
        // form on every keystroke of the message.
        const email = getValues("email") ?? "";
        const message = getValues("message") ?? "";

        stage = "create_intent";
        const response = await fetch("/api/create-payment-intent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            orderId,
            email,
            message,
            musicOption,
            musicLink: musicLinkValue,
            deliveryMethod,
            danceExtended,
            photoUrl,
            musicFileUrl,
            totalPrice,
            currency: localCurrency,
            hasCustomSong: musicOption === "custom",
            isExpress: deliveryMethod === "express",
            promoCode: appliedPromo?.code,
            attribution: getAttributionPayload(),
            posthog: getPostHogOrderContext(),
            locale: activeLocale,
            adsConsent: hasAdsConsent(),
            checkoutVariant: checkoutVariantFor(orderId),
          }),
        });
        status = response.status;

        if (!response.ok) {
          const err = (await response.json().catch(() => null)) as { error?: string } | null;
          throw new Error(err?.error ?? "Payment failed");
        }

        stage = "intent_response";
        const payload = (await response.json()) as {
          clientSecret?: string;
          amount?: number;
          currency?: string;
          paymentMethodTypes?: string[];
        };
        if (!payload.clientSecret || typeof payload.amount !== "number" || !Number.isInteger(payload.amount) || payload.currency !== localCurrency.toLowerCase()) {
          throw new Error("Invalid Stripe payment details");
        }
        const intent = { clientSecret: payload.clientSecret, orderId, amount: payload.amount, currency: payload.currency };
        preparedPaymentRef.current = intent;
        setPreparedPayment(intent);

        // checkout_initiated deliberately does NOT fire here. This setup runs on
        // its own the moment step 3 is reached, so firing it here would count
        // people who never chose to pay — which is exactly what made the
        // conversion rate look like it collapsed when the payment step changed.
        // It fires on the pay click instead.

        setCurrentOrderId(orderId);
        setAlipayAvailable(payload.paymentMethodTypes?.includes("alipay") ?? false);
        return intent;
      } catch (err) {
        console.error("Payment setup error:", err);
        // A customer who never gets a payment form can't fail at paying, so this
        // has to be told apart from an abandonment.
        captureEvent(ANALYTICS_EVENTS.PAYMENT_SETUP_FAILED, {
          payment_method: "card",
          order_id: orderId,
          stage,
          http_status: status,
          total_price: totalPrice,
          total_price_local: toCents(finalTotal),
          total_price_usd: toCents(finalTotalUsd),
          currency: localCurrency,
        });
        setPaymentSetupError(t("payment.setupError"));
        return null;
      } finally {
        setIsPreparingPayment(false);
        paymentSetupInFlightRef.current = null;
      }
    })();
    return paymentSetupInFlightRef.current;
  }, [
    resolveUploadedFiles,
    photo,
    getValues,
    musicOption,
    musicLinkValue,
    deliveryMethod,
    danceExtended,
    totalPrice,
    finalTotal,
    finalTotalUsd,
    localCurrency,
    appliedPromo,
    t,
  ]);

  useEffect(() => {
    if (currentStep !== 3 || cardFallbackNotice) return;
    let cancelled = false;
    const reportUnavailable = (reason: string) => {
      if (cancelled) return;
      setCardFallbackNotice(true);
      captureEvent(ANALYTICS_EVENTS.STRIPE_UNAVAILABLE, { reason, fallback: "paypal" });
    };
    import("@/components/CustomPaymentModal")
      .then((mod) => mod.preloadStripe())
      .then((stripe) => {
        if (!stripe) reportUnavailable("stripe_js_unavailable");
      })
      .catch(() => reportUnavailable("stripe_js_failed"));
    return () => { cancelled = true; };
  }, [currentStep, cardFallbackNotice]);

  useEffect(() => {
    if (currentStep !== 3 || cardFallbackNotice || !photo) return;
    if (preparedPayment || paymentSetupError || paymentSetupInFlightRef.current) return;
    setupCardPayment();
  }, [currentStep, cardFallbackNotice, photo, preparedPayment, paymentSetupError, paypalError, setupCardPayment]);

  const getPreparedPayment = () =>
    preparedPaymentRef.current ? Promise.resolve(preparedPaymentRef.current) : setupCardPayment();

  const closePayment = useCallback(() => setIsPaymentOpen(false), []);

  const trackStripeCheckout = (method: "card" | "alipay") => {
    captureEvent(ANALYTICS_EVENTS.CHECKOUT_INITIATED, {
      order_id: currentOrderId ?? sessionOrderId(),
      payment_method: method,
      checkout_variant: checkoutVariantFor(currentOrderId),
      music_option: musicOption,
      delivery_method: deliveryMethod,
      total_price: totalPrice,
      total_price_local: toCents(finalTotal),
      total_price_usd: toCents(finalTotalUsd),
      currency: localCurrency,
      ...(appliedPromo ? { promo_code: appliedPromo.code } : {}),
    });
  };

  // Also the return URL of redirect methods (Alipay): Stripe appends
  // payment_intent and redirect_status, which ConfirmRedirectPayment reads.
  const successPath = useMemo(() => {
    const qs = new URLSearchParams();
    if (currentOrderId) qs.set("orderId", currentOrderId);
    if (Number.isFinite(finalTotal)) qs.set("value", String(finalTotal));
    if (localCurrency) qs.set("currency", localCurrency);
    // Carried through the redirect so the success page can report a revenue
    // figure that is comparable across currencies.
    if (Number.isFinite(finalTotalUsd)) qs.set("valueUsd", String(finalTotalUsd));
    return `/${activeLocale}/success?${qs.toString()}`;
  }, [currentOrderId, finalTotal, finalTotalUsd, localCurrency, activeLocale]);

  const handlePaymentSuccess = useCallback((orderId: string) => {
    clearPhotoDraft();
    const url = new URL(successPath, window.location.origin);
    url.searchParams.set("orderId", orderId);
    window.location.href = url.href;
  }, [successPath]);

  const paymentAmount = preparedPayment?.amount ?? toStripeMinor(finalTotal, localCurrency);

  return (
    <section className="py-24 bg-dark relative overflow-hidden">
      {/* Background decorations */}
      <div className="absolute inset-0 corner-glow-primary-accent" />

      <div className="section-container relative">
        <div className="text-center mb-12">
          <span className="inline-block px-4 py-2 rounded-full bg-primary/10 text-primary text-sm font-medium mb-4">
            {t("badge")}
          </span>
          <h2 className="heading-2 text-white mb-4">{t("title")}</h2>
          {currentStep === 1 && (
            <div className="fusion-hero-price mb-4">
              <span>{tHero("priceFrom")}</span>
              <strong className="font-display">{formatMoney(localComponent("base"))}</strong>
            </div>
          )}
          <p className="text-white/60 max-w-xl mx-auto">
            {t("subtitle")}
          </p>
        </div>

        {introduction}

        <div className="max-w-6xl mx-auto mb-10">
          <StepIndicator
            currentStep={currentStep}
            labels={[t("sections.video"), t("sections.customize"), t("sections.payment")]}
            ariaLabel={t("progress", { completed: currentStep - 1, total: 3 })}
          />
        </div>

        <div className="max-w-6xl mx-auto">
          <form
            onSubmit={(event) => event.preventDefault()}
            className="grid gap-8 lg:grid-cols-12"
          >
            <div className="lg:col-span-7 space-y-6">
              {/* At step 1 and at payment: the two moments replays showed
                  visitors scrolling away to rewatch the examples. */}
              {currentStep !== 2 && <FormExampleVideo />}

              {currentStep === 1 && (
              <div className="glass-card p-6 space-y-6">
              {/* Message and e-mail come first, the photo last. Session replays
                  (Nov 2026) showed the photo as the point where phones were
                  lost: the gallery opens, the tab is left, sometimes discarded.
                  With the e-mail already typed, the draft keeps it. */}
              {/* Custom Message */}
              <div>
                <div className="flex items-start justify-between gap-4 mb-4">
                  <div>
                    <label htmlFor="order-message" className="block font-semibold text-white">
                      {t("message.label")} <span className="text-red-400">*</span>
                    </label>
                    <p className="text-white/70 text-sm mt-1">
                      {t("message.help")}
                    </p>
                  </div>
                  <MessageCounter control={control} />
                </div>

                <textarea
                  id="order-message"
                  {...register("message", { onChange: trackOrderStarted })}
                  placeholder={t("message.placeholder")}
                  maxLength={100}
                  rows={3}
                  className={cn(
                    "w-full px-4 py-3 border rounded-xl resize-none focus:outline-none focus:ring-2 focus:ring-primary bg-white/5 text-white placeholder:text-white/50 text-base min-h-[100px]",
                    errors.message ? "border-red-400" : "border-white/20"
                  )}
                />
                {errors.message && (
                  <p className="text-red-400 text-sm mt-2" role="alert">{errors.message.message}</p>
                )}
              </div>

              {/* Email */}
              <div className="border-t border-white/10 pt-6">
                <label htmlFor="order-email" className="block font-semibold mb-2 text-white">
                  {t("email.label")} <span className="text-red-400">*</span>
                </label>
                <p className="text-white/70 text-sm mb-4">
                  {t("email.help")}
                </p>
                <input
                  id="order-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  {...register("email", { onChange: trackOrderStarted })}
                  placeholder={t("email.placeholder")}
                  className={cn(
                    "w-full px-4 py-3 border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary bg-white/5 text-white placeholder:text-white/50 text-base h-12",
                    errors.email ? "border-red-400" : "border-white/20"
                  )}
                />
                {errors.email && (
                  <p className="text-red-400 text-sm mt-2" role="alert">{errors.email.message}</p>
                )}
              </div>

                {/* Photo Upload */}
                <div id="order-photo" className="border-t border-white/10 pt-6 scroll-mt-24">
                <div className="flex items-start justify-between gap-4 mb-4">
                  <div>
                    <label className="block font-semibold text-white">
                      {t("photo.label")} <span className="text-red-400">*</span>
                    </label>
                    {/* Says what the photo is for: nothing on the form did,
                        and visitors left it to rewatch the examples. */}
                    <p className="text-white/70 text-sm mt-1">
                      {t("photo.helpExample")}
                    </p>
                  </div>
                  <div className="hidden sm:flex items-center gap-2 text-white/70 text-sm">
                    <ShieldCheck size={16} className="text-accent" />
                    {t("photo.private")}
                  </div>
                </div>

                <div
                  onDrop={handlePhotoDrop}
                  onDragOver={(e) => e.preventDefault()}
                  className={cn(
                    "border-2 border-dashed rounded-2xl p-6 sm:p-8 text-center cursor-pointer transition-all",
                    photoPreview
                      ? "border-success bg-success/10"
                      : photoError
                      ? "border-red-400 bg-red-400/5"
                      : "border-white/20 hover:border-primary bg-white/5"
                  )}
                >
                  {photoProcessing ? (
                    <div className="flex flex-col items-center gap-3 py-6" role="status">
                      <Loader2 size={28} className="animate-spin text-primary" />
                      <p className="text-white/80 text-sm">{t("photo.processing")}</p>
                    </div>
                  ) : photoPreview ? (
                    <div className="relative inline-block">
                      <img
                        data-ph-no-capture
                        src={photoPreview}
                        alt={t("photo.previewAlt")}
                        className="max-h-56 rounded-2xl mx-auto"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          // Invalidate the in-flight upload too, or its late
                          // failure would show an error for a removed photo.
                          photoUploadSeqRef.current++;
                          photoUploadRef.current = null;
                          photoUrlRef.current = null;
                          setPhoto(null);
                          setPhotoPreview(null);
                          setPhotoError(null);
                          setPhotoRestored(false);
                          clearPhotoDraft();
                        }}
                        aria-label={t("photo.remove")}
                        className="absolute -top-2 -right-2 w-7 h-7 bg-error text-white rounded-full flex items-center justify-center"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ) : (
                    <label className="cursor-pointer block">
                      <div className="mx-auto w-14 h-14 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mb-4">
                        <Upload size={26} className="text-white/60" />
                      </div>
                      {/* "Drop your image here" means nothing on a phone. */}
                      <p className="sm:hidden text-white font-semibold">{t("photo.chooseGallery")}</p>
                      <p className="hidden sm:block text-white/80 font-medium">{t("photo.dropHere")}</p>
                      <p className="hidden sm:block text-white/70 text-sm mt-1">
                        {t("photo.or")} <span className="text-primary font-semibold">{t("photo.browse")}</span>
                      </p>
                      <p className="text-xs text-white/60 mt-3">
                        {t("photo.formats")}
                      </p>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handlePhotoSelect(file);
                        }}
                        className="sr-only"
                      />
                    </label>
                  )}
                </div>
                {photoRestored && photoPreview && !photoError && (
                  <p className="text-success text-sm mt-2 flex items-center gap-1.5">
                    <Check size={14} aria-hidden="true" />
                    {t("photo.restored")}
                  </p>
                )}
                {photoError && (
                  <p className="text-red-400 text-sm mt-2" role="alert">{photoError}</p>
                )}
                {/* Answers, right where the photo is asked for, to the FAQ
                    questions visitors left the form to read (session replays,
                    Oct 2026): photo safety, "what if I don't like it",
                    delivery time. Shown on phones too, unlike the badge above. */}
                <ul className="mt-4 space-y-2 text-sm leading-relaxed text-white/80">
                  <li className="flex items-start gap-2">
                    <ShieldCheck size={16} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
                    {t("photo.trustPrivacy")}
                  </li>
                  <li className="flex items-start gap-2">
                    <RotateCcw size={16} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
                    {t("photo.trustRefund")}
                  </li>
                  <li className="flex items-start gap-2">
                    <Clock size={16} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
                    {tHero("trust.delivery")}
                  </li>
                </ul>
              </div>
              </div>
              )}

              {currentStep === 2 && (
              <>
              {/* Music Selection */}
              <div className="glass-card p-6">
                <label className="block font-semibold mb-4 text-white">{t("music.label")}</label>
                <div className="space-y-3">
                <label
                  className={cn(
                    "flex items-center gap-3 p-4 border rounded-xl cursor-pointer transition-all",
                    musicOption === "default"
                      ? "border-primary bg-primary/10"
                      : "border-white/20 hover:border-primary/50 bg-white/5"
                  )}
                >
                  <input
                    type="radio"
                    {...register("musicOption")}
                    value="default"
                    className="w-5 h-5 text-primary"
                  />
                  <div className="flex-1">
                    <p className="font-medium text-white">🎵 {t("music.default.title")}</p>
                    <p className="text-sm text-white/80">
                      {t("music.default.subtitle")}
                    </p>
                  </div>
                  <span className="font-semibold text-primary">{t("music.default.price")}</span>
                </label>

                <label
                  className={cn(
                    "flex items-center gap-3 p-4 border rounded-xl cursor-pointer transition-all",
                    musicOption === "custom"
                      ? "border-primary bg-primary/10"
                      : "border-white/20 hover:border-primary/50 bg-white/5"
                  )}
                >
                  <input
                    type="radio"
                    {...register("musicOption")}
                    value="custom"
                    className="w-5 h-5 text-primary"
                  />
                  <div className="flex-1">
                    <p className="font-medium text-white">🎶 {t("music.custom.title")}</p>
                    <p className="text-sm text-white/80">
                      {t("music.custom.subtitle")}
                    </p>
                  </div>
                  <span className="font-semibold text-primary">
                    +{formatMoney(localComponent("customSong"))}
                  </span>
                </label>
              </div>

              {musicOption === "custom" && (
                <div className="mt-4 space-y-3">
                  <input
                    id="order-music-link"
                    type="text"
                    {...register("musicLink")}
                    placeholder={t("music.linkPlaceholder")}
                    className={cn(
                      "w-full px-4 py-3 border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary bg-white/5 text-white placeholder:text-white/50 text-base h-12",
                      errors.musicLink ? "border-red-400" : "border-white/20"
                    )}
                  />
                  {errors.musicLink && (
                    <p className="text-red-400 text-sm">{errors.musicLink.message}</p>
                  )}
                  {musicEmbed?.platform === "youtube" && (
                    <div className="rounded-xl overflow-hidden border border-white/20 bg-black/20">
                      <iframe
                        key={musicEmbed.embedUrl}
                        src={musicEmbed.embedUrl}
                        className="w-full aspect-video"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                        title={t("music.previewTitle")}
                      />
                    </div>
                  )}
                  {musicEmbed?.platform === "spotify" && (
                    <iframe
                      key={musicEmbed.embedUrl}
                      src={musicEmbed.embedUrl}
                      className="w-full rounded-xl"
                      style={{ height: 152 }}
                      allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
                      title={t("music.previewTitle")}
                    />
                  )}
                  {musicEmbed?.platform === "soundcloud" && (
                    <div className="rounded-xl overflow-hidden border border-white/20 bg-black/20">
                      <iframe
                        key={musicEmbed.embedUrl}
                        src={musicEmbed.embedUrl}
                        className="w-full h-[166px]"
                        allow="autoplay"
                        title={t("music.previewTitle")}
                      />
                    </div>
                  )}
                  <div className="text-center text-white/70 text-sm">{t("music.or")}</div>
                  <div className="border border-white/20 rounded-xl p-4 bg-white/5">
                    <label className="cursor-pointer flex items-center justify-center gap-2">
                      <Upload size={20} className="text-white/70" />
                      <span className="text-white/60">
                        {musicFile ? musicFile.name : t("music.filePlaceholder")}
                      </span>
                      <input
                        type="file"
                        accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/aac,.m4a"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            setMusicError(null);
                            // Same ceiling as /api/upload, checked before the upload.
                            if (file.size > 10 * 1024 * 1024) {
                              setMusicError(t("errors.musicTooLarge"));
                              return;
                            }
                            clearErrors(["musicLink"]);
                            setMusicFile(file);
                            musicFileUrlRef.current = null;
                            beginMusicUpload(file);
                          }
                        }}
                        className="sr-only"
                      />
                    </label>
                  </div>
                  {musicError && (
                    <p className="text-red-400 text-sm" role="alert">{musicError}</p>
                  )}
                </div>
              )}
              </div>

              {/* Delivery Method */}
              <div className="glass-card p-6">
                <label className="block font-semibold mb-4 text-white">{t("delivery.label")}</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label
                  className={cn(
                    "flex flex-col items-center p-4 border rounded-xl cursor-pointer transition-all text-center",
                    deliveryMethod === "standard"
                      ? "border-primary bg-primary/10"
                      : "border-white/20 hover:border-primary/50 bg-white/5"
                  )}
                >
                  <input
                    type="radio"
                    {...register("deliveryMethod")}
                    value="standard"
                    className="sr-only"
                  />
                  <p className="font-medium text-white">{t("delivery.standard.title")}</p>
                  <p className="text-sm text-white/80">{t("delivery.standard.time")}</p>
                  <p className="text-primary font-semibold mt-1">{t("delivery.standard.price")}</p>
                  {deliveryMethod === "standard" && (
                    <Check size={20} className="text-primary mt-2" />
                  )}
                </label>

                <label
                  className={cn(
                    "flex flex-col items-center p-4 border rounded-xl cursor-pointer transition-all text-center",
                    deliveryMethod === "express"
                      ? "border-primary bg-primary/10"
                      : "border-white/20 hover:border-primary/50 bg-white/5"
                  )}
                >
                  <input
                    type="radio"
                    {...register("deliveryMethod")}
                    value="express"
                    className="sr-only"
                  />
                  <p className="font-medium text-white">{t("delivery.express.title")}</p>
                  <p className="text-sm text-white/80">{t("delivery.express.time")}</p>
                  <p className="text-primary font-semibold mt-1">
                    +{formatMoney(localComponent("expressDelivery"))}
                  </p>
                  {deliveryMethod === "express" && (
                    <Check size={20} className="text-primary mt-2" />
                  )}
                </label>
              </div>
              </div>

              {/* The "extended dance" add-on was removed in Oct 2026 (2% of
                  orders); danceExtended stays in the form state, always false,
                  so the pricing code keeps working for past orders. */}

              {/* Promo code — settled here, before step 3, so the payment
                  form (created the instant step 3 loads) always reflects the
                  final price. */}
              {(promoEnabled || appliedPromo || promoError) && (
                <div className="glass-card p-6">
                  <label htmlFor="order-promo" className="block font-semibold text-white mb-3">
                    {t("promo.label")}
                  </label>
                  {appliedPromo ? (
                    <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-success bg-success/10 text-sm">
                      <span className="text-white">
                        {t("promo.appliedLabel")}: <span className="font-semibold">{appliedPromo.code}</span>
                      </span>
                      <button
                        type="button"
                        onClick={handleRemovePromo}
                        className="text-white/70 hover:text-white underline"
                      >
                        {t("promo.remove")}
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <input
                        id="order-promo"
                        type="text"
                        value={promoInput}
                        onChange={(e) => setPromoInput(e.target.value)}
                        placeholder={t("promo.placeholder")}
                        className="flex-1 min-w-0 px-4 py-3 border border-white/20 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary bg-white/5 text-white placeholder:text-white/50 text-base h-12"
                      />
                      <button
                        type="button"
                        onClick={handleApplyPromo}
                        disabled={promoChecking || !promoInput.trim()}
                        className="px-4 rounded-xl border border-white/20 bg-white/5 text-white font-medium hover:border-primary/50 disabled:cursor-not-allowed disabled:border-dashed shrink-0"
                      >
                        {promoChecking ? t("promo.applying") : t("promo.apply")}
                      </button>
                    </div>
                  )}
                  {promoError && <p className="text-red-400 text-sm mt-2">{promoError}</p>}
                </div>
              )}
              </>
              )}

              {/* On phones the summary card renders below the buttons, so the
                  amount is restated right above the pay button. */}
              {currentStep === 3 && (
                <div className="lg:hidden flex items-center justify-between rounded-2xl border border-white/10 bg-white/5 px-5 py-3 text-white">
                  <span className="font-semibold">{t("summary.total")}</span>
                  <span className="text-lg font-bold text-secondary">{formatMoney(finalTotal)}</span>
                </div>
              )}

              {/* Step navigation. data-cta-avoid keeps the chat bubble from
                  parking on top of these buttons — see ChatWidget. */}
              <div className="flex gap-3 pt-2" data-cta-avoid>
                {currentStep > 1 && (
                  <button
                    type="button"
                    onClick={goBack}
                    disabled={currentStep === 3 && isPreparingPayment}
                    className="btn-secondary py-4 px-6 flex items-center justify-center gap-2 shrink-0"
                  >
                    <ArrowLeft size={18} />
                    {t("nav.back")}
                  </button>
                )}

                {currentStep < 3 ? (
                  <button
                    type="button"
                    onClick={currentStep === 1 ? goToStep2 : goToStep3}
                    disabled={currentStep === 1 && photoProcessing}
                    className="btn-primary flex-1 py-4 text-base flex items-center justify-center gap-2 min-h-[56px]"
                  >
                    {t("nav.next")}
                    <ArrowRight size={18} />
                  </button>
                ) : (
                  <button
                    id="resume-payment"
                    type="button"
                    onClick={() => setIsPaymentOpen(true)}
                    className="btn-primary flex-1 py-4 text-base flex items-center justify-center gap-2 min-h-[56px]"
                  >
                    <Lock size={18} aria-hidden="true" />
                    {tPayment("title")}
                  </button>
                )}
              </div>

              {/* Reassurance and implicit terms, right under the pay button
                  where the decision is made (on phones the summary card with
                  the trust tiles renders further down). */}
              {currentStep === 3 && (
                <div className="text-center space-y-2" data-cta-avoid>
                  {/* Social proof where 30 % of visitors stopped (PostHog,
                      Oct 2026): they saw the price but did not press pay. */}
                  <div className="text-sm text-white/80">
                    <p>
                      <span className="text-secondary" aria-hidden="true">★★★★★</span>{" "}
                      <span className="font-semibold">{tHero("trust.rating")}</span>
                      {" · "}
                      {tHero("ordersThisYear")}
                    </p>
                    <p className="text-xs text-white/60 italic mt-1">
                      &ldquo;{tHero("miniReview.text")}&rdquo; — {tHero("miniReview.name")}
                    </p>
                  </div>
                  <p className="text-sm text-white/80">
                    {t("reassurance", {
                      time: t(deliveryMethod === "express" ? "delivery.express.time" : "delivery.standard.time"),
                    })}
                  </p>
                </div>
              )}
            </div>

            <div className="lg:col-span-5">
              <div className="lg:sticky lg:top-24 space-y-4">

            <section className="fusion-order-summary" aria-labelledby="order-summary-title">
              <div className="fusion-summary-image">
                <NextImage src="/fusion/hero-team.webp" alt="" fill unoptimized />
              </div>
              <div className="fusion-summary-details">
                <h3 id="order-summary-title">{t("summary.title")}</h3>
                <dl className="space-y-3 text-sm">
                  <div className="fusion-summary-product">
                    <dt>
                      <strong>{t("summary.items.base")}</strong>
                      <span>{t("summary.personalizedGift")}</span>
                    </dt>
                    <dd>{formatMoney(localComponent("base"))}</dd>
                  </div>
                  {musicOption === "custom" && (
                    <div>
                      <dt>{t("summary.items.customSong")}</dt>
                      <dd>+{formatMoney(localComponent("customSong"))}</dd>
                    </div>
                  )}
                  <div className="fusion-summary-delivery">
                    <dt>
                      {t(deliveryMethod === "express" ? "summary.items.express" : "summary.standardDelivery")}
                      <span>{t(deliveryMethod === "express" ? "delivery.express.time" : "delivery.standard.time")}</span>
                    </dt>
                    <dd>{deliveryMethod === "express" ? `+${formatMoney(localComponent("expressDelivery"))}` : t("delivery.standard.price")}</dd>
                  </div>
                  {danceExtended && (
                    <div>
                      <dt>{t("summary.items.danceExtended")}</dt>
                      <dd>+{formatMoney(localComponent("danceExtended"))}</dd>
                    </div>
                  )}
                  {appliedPromo && discountLocal > 0 && (
                    <div className="text-success">
                      <dt>{t("summary.discount", { code: appliedPromo.code })}</dt>
                      <dd>-{formatMoney(discountLocal)}</dd>
                    </div>
                  )}
                  <div className="fusion-summary-total">
                    <dt>{t("summary.total")}</dt>
                    <dd aria-live="polite">{formatMoney(finalTotal)}</dd>
                  </div>
                </dl>
                {usesLiveRate && ratesNote && (
                  <p className="mt-2 text-xs text-slate-600">{ratesNote}</p>
                )}
              </div>
            </section>

            <ul className="flex flex-wrap justify-center gap-x-2 gap-y-1 text-center text-sm text-white/70" role="list">
              <li>{t("trust.secure")}</li>
              <li><span aria-hidden="true" className="me-2">·</span>{t("trust.private")}</li>
            </ul>

              </div>
            </div>
          </form>
        </div>
      </div>

      {(currentStep === 2 || isPaymentOpen) && (
        <CustomPaymentModal
          isOpen={isPaymentOpen}
          stepStartedAt={paymentStepStartedAt.current}
          onClose={closePayment}
          clientSecret={preparedPayment?.clientSecret ?? null}
          getPreparedPayment={getPreparedPayment}
          amountMinor={paymentAmount}
          amount={formatMoney(paymentAmount / (ZERO_DECIMAL_CURRENCIES.has(localCurrency) ? 1 : 100))}
          productName={t("productName")}
          photoPreview={photoPreview}
          email={getValues("email") ?? ""}
          orderId={currentOrderId ?? orderIdRef.current}
          value={finalTotal}
          valueUsd={finalTotalUsd}
          currency={localCurrency}
          onSuccess={handlePaymentSuccess}
          alipayAvailable={alipayAvailable}
          successPath={successPath}
          onPayPal={submitPayPal}
          onStripeSubmit={trackStripeCheckout}
          setupError={paymentSetupError}
          onRetry={setupCardPayment}
          paypalError={paypalError}
          cardFallbackNotice={cardFallbackNotice}
          walletSlot={(lock) => (
            <WalletButtons
              isOpen={isPaymentOpen}
              stepStartedAt={paymentStepStartedAt.current}
              amount={paymentAmount}
              getPreparedPayment={getPreparedPayment}
              orderId={currentOrderId ?? orderIdRef.current}
              locale={activeLocale}
              value={finalTotal}
              valueUsd={finalTotalUsd}
              currency={localCurrency}
              onSuccess={handlePaymentSuccess}
              {...lock}
            />
          )}
        />
      )}
    </section>
  );
}
