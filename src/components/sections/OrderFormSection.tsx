"use client";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useForm, useWatch, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Upload, X, Check, Loader2, Lock, ShieldCheck, Clock, RotateCcw, Sparkles, CreditCard, Wallet, ArrowLeft, ArrowRight, AlertTriangle } from "lucide-react";
import { withPostHog } from "@/lib/posthogClient";
import { cn, visitorCurrency, type CurrencyCode, PRICES, ORDER_DRAFT_STORAGE_KEY } from "@/lib/utils";
import { useExchangeRates } from "@/lib/useExchangeRates";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import dynamic from "next/dynamic";
import { ANALYTICS_EVENTS, captureEvent } from "@/lib/analyticsEvents";
import { getAttributionPayload } from "@/lib/attribution";
import { getGeoCountry, hasAdsConsent } from "@/lib/consent";
import { checkoutVariantFor } from "@/lib/checkoutVariant";
import { resolveLocalPriceComponent } from "@/lib/currency";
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
    paymentMethod: z.enum(["card", "paypal"]),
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

function VisaLogo() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-auto" style={{ color: "#1434CB" }}>
      <title>Visa</title>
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
      <title>Mastercard</title>
      <circle cx="9" cy="12" r="7" fill="#EB001B" />
      <circle cx="15" cy="12" r="7" fill="#F79E1B" />
      <path fill="#FF5F00" d="M12 17.5a7 7 0 010-11 7 7 0 000 11z" />
    </svg>
  );
}

function AmexLogo() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-auto" style={{ color: "#2E77BC" }}>
      <title>American Express</title>
      <rect width="24" height="24" rx="2" fill="currentColor" />
      <text x="12" y="14" textAnchor="middle" fill="white" fontSize="6" fontWeight="bold">
        AMEX
      </text>
    </svg>
  );
}

function PayPalLogo() {
  return (
    <svg
      role="img"
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="PayPal"
      className="h-5 w-auto"
      style={{ color: "#003087" }}
    >
      <title>PayPal</title>
      <path
        fill="currentColor"
        d="M15.607 4.653H8.941L6.645 19.251H1.82L4.862 0h7.995c3.754 0 6.375 2.294 6.473 5.513-.648-.478-2.105-.86-3.722-.86m6.57 5.546c0 3.41-3.01 6.853-6.958 6.853h-2.493L11.595 24H6.74l1.845-11.538h3.592c4.208 0 7.346-3.634 7.153-6.949a5.24 5.24 0 0 1 2.848 4.686M9.653 5.546h6.408c.907 0 1.942.222 2.363.541-.195 2.741-2.655 5.483-6.441 5.483H8.714Z"
      />
    </svg>
  );
}

function CardLogos() {
  return (
    <div className="flex items-center gap-2">
      <VisaLogo />
      <MastercardLogo />
      <AmexLogo />
    </div>
  );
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

export default function OrderFormSection() {
  const t = useTranslations("OrderForm");
  const tHero = useTranslations("Hero");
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
  // react-hook-form + zodResolver can populate a field's error the instant
  // it first mounts (e.g. the terms checkbox has no defaultValue), before
  // the user ever tried to submit. Only surface validation errors after a
  // genuine submit attempt so nothing looks broken on arrival at step 3.
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [stripeClientSecret, setStripeClientSecret] = useState<string | null>(null);
  const [isStripeModalOpen, setIsStripeModalOpen] = useState(false);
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
      paymentMethod: "card",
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
  const paymentMethod = watch("paymentMethod");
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

  const paymentSetupInFlightRef = useRef(false);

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

  // Resolves a price component in the active local currency. EUR keeps the USD
  // numerical price (€20 for $20); other currencies use an admin override or
  // the live rate. Mirrors the server-side resolveLocalCharge logic.
  const localComponent = useMemo(() => {
    const override = priceOverrides[localCurrency];
    const rate = localCurrency === "USD" ? 1 : rates[localCurrency] ?? 1;
    return (key: "base" | "customSong" | "expressDelivery" | "danceExtended") => {
      return resolveLocalPriceComponent({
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
          reason: err instanceof Error ? err.message : String(err),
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
    setStripeClientSecret(null);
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
    let ok = true;

    // Checked in the order the fields appear (message, e-mail, photo) so the
    // first failure is the one scrolled to.
    let firstInvalid: string | null = null;

    clearErrors(["message", "email"]);
    const messageValue = getValues("message") ?? "";
    if (messageValue.trim().length < 3) {
      setError("message", { type: "manual", message: t("errors.messageMin") });
      ok = false;
      firstInvalid ??= "order-message";
    } else if (messageValue.length > 100) {
      setError("message", { type: "manual", message: t("errors.messageMax") });
      ok = false;
      firstInvalid ??= "order-message";
    }
    // Trimmed: a trailing space from the phone keyboard's autocomplete made a
    // valid address fail, and the server trims it anyway.
    const emailValue = (getValues("email") ?? "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) {
      setError("email", { type: "manual", message: t("errors.emailInvalid") });
      ok = false;
      firstInvalid ??= "order-email";
    } else if (emailValue !== getValues("email")) {
      setValue("email", emailValue);
    }

    if (!photo) {
      setPhotoError(t("alerts.photoMissing"));
      ok = false;
      firstInvalid ??= "order-photo";
    } else {
      setPhotoError(null);
    }

    if (!ok) {
      if (firstInvalid) revealField(firstInvalid);
      return;
    }
    // Identify as soon as the e-mail is known, not at the payment step: the
    // events before and after the payment then share one person, which the
    // Nov 2026 funnel analysis had to reconstruct by hand.
    withPostHog((ph) => ph.identify(emailValue, { email: emailValue }));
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
        revealField("order-music-link");
        return;
      }
    }
    // "My own song" is a paid extra: without a link or a file there is nothing
    // to dance to, and the server now rejects the order.
    if (musicOption === "custom" && !linkValue && !musicFile) {
      setError("musicLink", { type: "manual", message: t("errors.musicRequired") });
      revealField("order-music-link");
      return;
    }
    captureEvent(ANALYTICS_EVENTS.ORDER_FORM_STEP_COMPLETED, { step: 2 });
    // The true denominator for the payment step. checkout_initiated can't play
    // that role: on the card path it only fires once the PaymentIntent exists,
    // so everyone lost during the upload + round trip is invisible to it.
    captureEvent(ANALYTICS_EVENTS.PAYMENT_STEP_VIEWED, {
      payment_method: paymentMethod,
      checkout_variant: checkoutVariantFor(sessionOrderId()),
      music_option: musicOption,
      delivery_method: deliveryMethod,
      total_price: totalPrice,
      total_price_local: toCents(finalTotal),
      total_price_usd: toCents(finalTotalUsd),
      currency: localCurrency,
    });
    setCurrentStep(3);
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
        setStripeClientSecret(null);
        setCurrentOrderId(null);
        setPaymentSetupError(null);
      }
      return step > 1 ? ((step - 1) as 1 | 2) : step;
    });
    scrollToOrderTop();
  };

  // PayPal only — its checkout is an external redirect, not a Stripe Element,
  // so it stays behind the generic form submit rather than the eager,
  // inline setup used for card (see setupCardPayment below).
  const onSubmit = async (data: OrderFormData) => {
    if (!photo) {
      setPhotoError(t("alerts.photoMissing"));
      setCurrentStep(1);
      return;
    }
    if (data.paymentMethod !== "paypal") return;
    setPaypalError(null);

    captureEvent(ANALYTICS_EVENTS.CHECKOUT_INITIATED, {
      payment_method: data.paymentMethod,
      music_option: musicOption,
      delivery_method: deliveryMethod,
      total_price: totalPrice,
      total_price_local: toCents(finalTotal),
      total_price_usd: toCents(finalTotalUsd),
      currency: localCurrency,
      ...(appliedPromo ? { promo_code: appliedPromo.code } : {}),
    });
    withPostHog((ph) => ph.identify(data.email, { email: data.email }));

    setIsSubmitting(true);

    try {
      const orderId = sessionOrderId();
      setCurrentOrderId(orderId);
      const { photoUrl, musicFileUrl } = await resolveUploadedFiles();

      const response = await fetch("/api/paypal/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId,
          ...data,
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
          locale: activeLocale,
          adsConsent: hasAdsConsent(),
          checkoutVariant: checkoutVariantFor(orderId),
        }),
      });

      if (!response.ok) {
        const err = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error ?? "PayPal checkout failed");
      }

      const payload = (await response.json()) as { url?: string };
      if (payload.url) {
        // Last event we can record on our own domain — everything after this
        // happens on PayPal's.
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
      }
    } catch (error) {
      console.error("Checkout error:", error);
      captureEvent(ANALYTICS_EVENTS.PAYMENT_SETUP_FAILED, {
        payment_method: "paypal",
        reason: error instanceof Error ? error.message : String(error),
        total_price: totalPrice,
        total_price_local: toCents(finalTotal),
        total_price_usd: toCents(finalTotalUsd),
        currency: localCurrency,
      });
      setPaypalError(t("alerts.genericError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Card path: as soon as the customer reaches step 3 with "Card" selected,
  // upload the photo/music and create the order + Stripe PaymentIntent so the
  // payment form can render inline right there — no separate click-to-reveal
  // step, no popup.
  const setupCardPayment = useCallback(async () => {
    if (!photo || paymentSetupInFlightRef.current) return;
    paymentSetupInFlightRef.current = true;
    setIsPreparingPayment(true);
    setPaymentSetupError(null);

    try {
      const { photoUrl, musicFileUrl } = await resolveUploadedFiles();
      // Read at call time, not watched: a watch here re-rendered the whole
      // form on every keystroke of the message.
      const email = getValues("email") ?? "";
      const message = getValues("message") ?? "";

      const orderId = sessionOrderId();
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
          locale: activeLocale,
          adsConsent: hasAdsConsent(),
          checkoutVariant: checkoutVariantFor(orderId),
        }),
      });

      if (!response.ok) {
        const err = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error ?? "Payment failed");
      }

      const payload = (await response.json()) as { clientSecret?: string; paymentMethodTypes?: string[] };
      if (!payload.clientSecret) throw new Error("Missing payment client secret");

      // checkout_initiated deliberately does NOT fire here. This setup runs on
      // its own the moment step 3 is reached, so firing it here would count
      // people who never chose to pay — which is exactly what made the
      // conversion rate look like it collapsed when the payment step changed.
      // It fires on the pay click instead, in openCardPayment.
      withPostHog((ph) => ph.identify(email, { email }));

      setCurrentOrderId(orderId);
      setStripeClientSecret(payload.clientSecret);
      setAlipayAvailable(payload.paymentMethodTypes?.includes("alipay") ?? false);
    } catch (err) {
      console.error("Payment setup error:", err);
      // A customer who never gets a payment form can't fail at paying, so this
      // has to be told apart from an abandonment.
      captureEvent(ANALYTICS_EVENTS.PAYMENT_SETUP_FAILED, {
        payment_method: "card",
        reason: err instanceof Error ? err.message : String(err),
        total_price: totalPrice,
        total_price_local: toCents(finalTotal),
        total_price_usd: toCents(finalTotalUsd),
        currency: localCurrency,
      });
      setPaymentSetupError(t("payment.setupError"));
    } finally {
      setIsPreparingPayment(false);
      paymentSetupInFlightRef.current = false;
    }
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

  // Stripe.js blocked or unreachable (ad blockers, Samsung Internet's
  // tracker blocking, flaky networks): card payment can never work, so switch
  // to PayPal instead of leaving the customer on a button that cannot work.
  // A customer lost exactly this way on 16 Nov 2026 ("Failed to load
  // Stripe.js", four setup failures, no order).
  const switchToPaypal = useCallback(
    (reason: string) => {
      if (getValues("paymentMethod") !== "card") return;
      setValue("paymentMethod", "paypal");
      setCardFallbackNotice(true);
      captureEvent(ANALYTICS_EVENTS.STRIPE_UNAVAILABLE, { reason, fallback: "paypal" });
    },
    [getValues, setValue]
  );

  useEffect(() => {
    if (currentStep !== 3 || paymentMethod !== "card") return;
    let cancelled = false;
    import("@/components/CustomPaymentModal")
      .then((mod) => mod.preloadStripe())
      .then((stripe) => {
        if (!cancelled && !stripe) switchToPaypal("stripe_js_unavailable");
      })
      .catch((err) => {
        if (!cancelled) switchToPaypal(err instanceof Error ? err.message : "stripe_js_failed");
      });
    return () => {
      cancelled = true;
    };
  }, [currentStep, paymentMethod, switchToPaypal]);

  useEffect(() => {
    if (currentStep !== 3) return;
    if (paymentMethod !== "card") return;
    if (!photo) return;
    if (stripeClientSecret || paymentSetupError || paymentSetupInFlightRef.current) return;
    setupCardPayment();
  }, [currentStep, paymentMethod, photo, stripeClientSecret, paymentSetupError, setupCardPayment]);

  // Card pays through the modal. The click is the moment the customer commits,
  // so it's where checkout_initiated belongs.
  const openCardPayment = () => {
    // Recorded before any guard. Both early returns below used to be silent,
    // which made a click the terms checkbox swallowed look exactly like never
    // having clicked — five customers reached this step and left with nothing
    // recorded either way.
    captureEvent(ANALYTICS_EVENTS.PAYMENT_CTA_CLICKED, {
      payment_method: "card",
      total_price_usd: toCents(finalTotalUsd),
      currency: localCurrency,
    });

    if (!stripeClientSecret) {
      captureEvent(ANALYTICS_EVENTS.PAYMENT_BLOCKED_NOT_READY, {
        payment_method: "card",
        preparing: isPreparingPayment,
      });
      return;
    }

    captureEvent(ANALYTICS_EVENTS.CHECKOUT_INITIATED, {
      payment_method: "card",
      checkout_variant: checkoutVariantFor(currentOrderId),
      music_option: musicOption,
      delivery_method: deliveryMethod,
      total_price: totalPrice,
      total_price_local: toCents(finalTotal),
      total_price_usd: toCents(finalTotalUsd),
      currency: localCurrency,
      ...(appliedPromo ? { promo_code: appliedPromo.code } : {}),
    });
    setIsStripeModalOpen(true);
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

  const handlePaymentSuccess = useCallback(() => {
    clearPhotoDraft();
    window.location.href = successPath;
  }, [successPath]);

  return (
    <section id="order" className="py-24 bg-dark relative overflow-hidden">
      {/* Background decorations */}
      <div className="absolute inset-0 corner-glow-primary-accent" />

      <div className="section-container relative">
        <div className="text-center mb-12">
          <span className="inline-block px-4 py-2 rounded-full bg-primary/10 text-primary text-sm font-medium mb-4">
            {t("badge")}
          </span>
          <h2 className="heading-2 text-white mb-4">{t("title")}</h2>
          <p className="text-white/60 max-w-xl mx-auto">
            {t("subtitle")}
          </p>
        </div>

        <div className="max-w-6xl mx-auto mb-10">
          <StepIndicator
            currentStep={currentStep}
            labels={[t("sections.video"), t("sections.customize"), t("sections.payment")]}
            ariaLabel={t("progress", { completed: currentStep - 1, total: 3 })}
          />
        </div>

        <div className="max-w-6xl mx-auto">
          <form
            onSubmit={handleSubmit(onSubmit, () => setHasAttemptedSubmit(true))}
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
                  {...register("message")}
                  onFocus={trackOrderStarted}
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
                  {...register("email")}
                  onFocus={trackOrderStarted}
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
                        {t("photo.or")} <span className="text-primary-400 font-semibold">{t("photo.browse")}</span>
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
                <ul className="mt-4 space-y-1.5 text-sm text-white/75">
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
                            setStripeClientSecret(null);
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
                  <p className="text-primary-400 font-semibold mt-1">{t("delivery.standard.price")}</p>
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
                  <p className="text-primary-400 font-semibold mt-1">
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
                        className="px-4 rounded-xl border border-white/20 bg-white/5 text-white font-medium hover:border-primary/50 disabled:opacity-50 shrink-0"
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

              {currentStep === 3 && (
              <>
              {/* Payment Method */}
              <div className="glass-card p-6">
                <div className="flex items-center gap-2">
                  <CreditCard size={18} className="text-primary" />
                  <label className="font-semibold text-white">{t("payment.label")}</label>
                </div>
                <p className="text-white/60 text-xs mt-1 mb-4">{t("payment.help")}</p>

                <div className="space-y-3">
                  {/* Credit card */}
                  <label
                    className={cn(
                      "relative flex items-center gap-4 p-4 border rounded-2xl cursor-pointer transition-all",
                      paymentMethod === "card"
                        ? "border-primary bg-primary/10 ring-2 ring-primary/40 shadow-lg shadow-primary/10"
                        : "border-white/15 hover:border-primary/40 hover:bg-white/[0.07] bg-white/5"
                    )}
                  >
                    <input
                      type="radio"
                      {...register("paymentMethod")}
                      value="card"
                      className="sr-only"
                    />
                    <span
                      className={cn(
                        "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-all",
                        paymentMethod === "card" ? "border-primary bg-primary" : "border-white/30"
                      )}
                    >
                      {paymentMethod === "card" && (
                        <Check size={12} strokeWidth={3} className="text-white" />
                      )}
                    </span>
                    <span
                      className={cn(
                        "hidden sm:flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors",
                        paymentMethod === "card" ? "bg-primary/20" : "bg-white/10"
                      )}
                    >
                      <CreditCard
                        size={20}
                        className={paymentMethod === "card" ? "text-primary" : "text-white/60"}
                      />
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-white">{t("payment.card.title")}</p>
                      <p className="text-xs text-white/60">{t("payment.card.subtitle")}</p>
                    </div>
                    <div className="hidden sm:flex items-center gap-1.5 bg-white rounded-lg px-2.5 py-2 shrink-0">
                      <CardLogos />
                    </div>
                  </label>

                  {/* PayPal */}
                  <label
                    className={cn(
                      "relative flex items-center gap-4 p-4 border rounded-2xl cursor-pointer transition-all",
                      paymentMethod === "paypal"
                        ? "border-primary bg-primary/10 ring-2 ring-primary/40 shadow-lg shadow-primary/10"
                        : "border-white/15 hover:border-primary/40 hover:bg-white/[0.07] bg-white/5"
                    )}
                  >
                    <input
                      type="radio"
                      {...register("paymentMethod")}
                      value="paypal"
                      className="sr-only"
                    />
                    <span
                      className={cn(
                        "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-all",
                        paymentMethod === "paypal" ? "border-primary bg-primary" : "border-white/30"
                      )}
                    >
                      {paymentMethod === "paypal" && (
                        <Check size={12} strokeWidth={3} className="text-white" />
                      )}
                    </span>
                    <span
                      className={cn(
                        "hidden sm:flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors",
                        paymentMethod === "paypal" ? "bg-primary/20" : "bg-white/10"
                      )}
                    >
                      <Wallet
                        size={20}
                        className={paymentMethod === "paypal" ? "text-primary" : "text-white/60"}
                      />
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-white">PayPal</p>
                      <p className="text-xs text-white/60">{t("payment.paypal.subtitle")}</p>
                    </div>
                    <div className="hidden sm:flex items-center bg-white rounded-lg px-2.5 py-2 shrink-0">
                      <PayPalLogo />
                    </div>
                  </label>
                </div>

                {/* The card form itself lives in the payment modal, opened by
                    the pay button below. Only the setup state shows here: the
                    order + PaymentIntent are still prepared as soon as step 3
                    is reached, so the modal opens with nothing left to wait
                    for. */}
                {paymentMethod === "card" &&
                  stripeClientSecret &&
                  checkoutVariantFor(currentOrderId) === "wallets" && (
                    <WalletButtons
                      clientSecret={stripeClientSecret}
                      orderId={currentOrderId}
                      locale={activeLocale}
                      value={finalTotal}
                      valueUsd={finalTotalUsd}
                      currency={localCurrency}
                      onSuccess={handlePaymentSuccess}
                    />
                  )}

                {paymentMethod === "card" && paymentSetupError && (
                  <div className="mt-5 pt-5 border-t border-white/10 text-center flex flex-col items-center gap-3">
                    <AlertTriangle size={22} className="text-primary" aria-hidden="true" />
                    <p className="text-sm text-white/80">{paymentSetupError}</p>
                    <div className="flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        onClick={setupCardPayment}
                        className="btn-secondary py-2.5 px-5 text-sm"
                      >
                        {t("payment.retry")}
                      </button>
                      <button
                        type="button"
                        onClick={() => switchToPaypal("setup_failed_manual")}
                        className="btn-secondary py-2.5 px-5 text-sm inline-flex items-center gap-2"
                      >
                        <Wallet size={16} aria-hidden="true" />
                        {t("payment.usePaypal")}
                      </button>
                    </div>
                  </div>
                )}

                {paymentMethod === "paypal" && cardFallbackNotice && (
                  <p className="mt-4 text-sm text-white/80 bg-white/5 border border-white/10 rounded-xl p-3" role="status">
                    {t("payment.cardUnavailable")}
                  </p>
                )}
              </div>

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

              {paypalError && currentStep === 3 && paymentMethod === "paypal" && (
                <p className="text-red-400 text-sm text-center" role="alert">{paypalError}</p>
              )}

              {/* Step navigation. data-cta-avoid keeps the chat bubble from
                  parking on top of these buttons — see ChatWidget. */}
              <div className="flex gap-3 pt-2" data-cta-avoid>
                {currentStep > 1 && (
                  <button
                    type="button"
                    onClick={goBack}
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
                ) : paymentMethod === "paypal" ? (
                  // PayPal is an external redirect, so it goes through the
                  // form's own submit.
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="btn-primary flex-1 py-4 text-base md:text-lg flex items-center justify-center gap-2 min-h-[56px]"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 size={20} className="animate-spin" />
                        {t("submit.processing")}
                      </>
                    ) : (
                      <>
                        <Wallet size={18} />
                        {t("submit.paypal")}
                      </>
                    )}
                  </button>
                ) : (
                  // Card opens the payment modal. Disabled only while the
                  // PaymentIntent is still being prepared in the background.
                  <button
                    type="button"
                    onClick={paymentSetupError ? setupCardPayment : openCardPayment}
                    disabled={(!stripeClientSecret && !paymentSetupError) || isPreparingPayment}
                    className="btn-primary flex-1 py-4 text-base md:text-lg flex items-center justify-center gap-2 min-h-[56px] disabled:opacity-60"
                  >
                    {paymentSetupError && !isPreparingPayment ? (
                      <>
                        <Lock size={18} />
                        {t("payment.retry")}
                      </>
                    ) : !stripeClientSecret ? (
                      <>
                        <Loader2 size={20} className="animate-spin" />
                        {t("payment.preparing")}
                      </>
                    ) : (
                      <>
                        <Lock size={18} />
                        {t("submit.pay", { amount: formatMoney(finalTotal) })}
                      </>
                    )}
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
                  <p className="text-xs text-white/50">
                    {t("terms.implicitPrefix")}{" "}
                    <Link href="/terms" className="underline hover:text-white/80">
                      {t("terms.terms")}
                    </Link>{" "}
                    {t("terms.and")}{" "}
                    <Link href="/refund" className="underline hover:text-white/80">
                      {t("terms.refund")}
                    </Link>
                  </p>
                </div>
              )}
            </div>

            <div className="lg:col-span-5">
              <div className="lg:sticky lg:top-24 space-y-4">

            {/* Price Summary */}
            <div className="bg-gradient-to-r from-primary/20 to-accent/20 border border-white/10 text-white p-6 rounded-3xl">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-semibold">{t("summary.title")}</h3>
                <Sparkles size={18} className="text-secondary" />
              </div>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span>{t("summary.items.base")}</span>
                  <span>{formatMoney(localComponent("base"))}</span>
                </div>
                {musicOption === "custom" && (
                  <div className="flex justify-between">
                    <span>{t("summary.items.customSong")}</span>
                    <span>+{formatMoney(localComponent("customSong"))}</span>
                  </div>
                )}
                {deliveryMethod === "express" && (
                  <div className="flex justify-between">
                    <span>{t("summary.items.express")}</span>
                    <span>+{formatMoney(localComponent("expressDelivery"))}</span>
                  </div>
                )}
                {appliedPromo && discountLocal > 0 && (
                  <div className="flex justify-between text-success">
                    <span>{t("summary.discount", { code: appliedPromo.code })}</span>
                    <span>-{formatMoney(discountLocal)}</span>
                  </div>
                )}
                <div className="border-t border-white/20 pt-2 mt-2">
                  <div className="flex justify-between text-lg font-bold">
                    <span>{t("summary.total")}</span>
                    <span className="text-secondary">{formatMoney(finalTotal)}</span>
                  </div>
                  {usesLiveRate && ratesNote && (
                    <p className="text-white/60 text-xs mt-2">{ratesNote}</p>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="flex flex-col items-center gap-2 glass-card px-3 py-4 text-center">
                <span className="flex items-center justify-center w-10 h-10 rounded-full bg-accent/15 border border-accent/30">
                  <Lock size={18} className="text-accent" />
                </span>
                <span className="text-xs font-medium text-white/80 leading-tight">
                  {t("trust.secure")}
                </span>
              </div>
              <div className="flex flex-col items-center gap-2 glass-card px-3 py-4 text-center">
                <span className="flex items-center justify-center w-10 h-10 rounded-full bg-success/15 border border-success/30">
                  <ShieldCheck size={18} className="text-success" />
                </span>
                <span className="text-xs font-medium text-white/80 leading-tight">
                  {t("trust.private")}
                </span>
              </div>
              <div className="flex flex-col items-center gap-2 glass-card px-3 py-4 text-center">
                <span className="flex items-center justify-center w-10 h-10 rounded-full bg-secondary/15 border border-secondary/30">
                  <Clock size={18} className="text-secondary" />
                </span>
                <span className="text-xs font-medium text-white/80 leading-tight">
                  {t("trust.delivery")}
                </span>
              </div>
            </div>

              </div>
            </div>
          </form>
        </div>
      </div>

      {stripeClientSecret && (
        <CustomPaymentModal
          isOpen={isStripeModalOpen}
          onClose={() => setIsStripeModalOpen(false)}
          clientSecret={stripeClientSecret}
          amount={formatMoney(finalTotal)}
          productName={t("productName")}
          orderId={currentOrderId}
          value={finalTotal}
          valueUsd={finalTotalUsd}
          currency={localCurrency}
          onSuccess={handlePaymentSuccess}
          alipayAvailable={alipayAvailable}
          successPath={successPath}
          walletSlot={
            <WalletButtons
              clientSecret={stripeClientSecret}
              orderId={currentOrderId}
              locale={activeLocale}
              value={finalTotal}
              valueUsd={finalTotalUsd}
              currency={localCurrency}
              onSuccess={handlePaymentSuccess}
            />
          }
        />
      )}
    </section>
  );
}
