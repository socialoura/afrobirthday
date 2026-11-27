"use client";

import { useRef, useState } from "react";
import { Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { siteMedia } from "@/lib/siteMedia";
import { ANALYTICS_EVENTS, captureEvent } from "@/lib/analyticsEvents";

/**
 * A short example right above the order form.
 *
 * Session replays (Nov 2026): most visitors who clicked "Order" scrolled back
 * up to the gallery to rewatch the examples before deciding, at step 1 and
 * even at the payment step, and many never came back down. Nothing loads
 * until the poster is tapped, so the form's own loading is untouched.
 */
export default function FormExampleVideo() {
  const t = useTranslations("OrderForm");
  const [playing, setPlaying] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  const start = () => {
    captureEvent(ANALYTICS_EVENTS.SHOWCASE_VIDEO_PLAYED, { location: "order_form" });
    setPlaying(true);
  };

  return (
    <div className="glass-card p-3 sm:p-4 flex items-center gap-4">
      <div className="relative w-24 sm:w-28 aspect-[9/16] shrink-0 rounded-xl overflow-hidden bg-black">
        {playing ? (
          <video
            ref={videoRef}
            src={siteMedia("blessing_video_principal.mp4")}
            poster={siteMedia("showcase_1-poster.webp")}
            autoPlay
            controls
            playsInline
            className="w-full h-full object-cover"
          />
        ) : (
          <button
            type="button"
            onClick={start}
            aria-label={t("example.play")}
            className="absolute inset-0 group"
          >
            <img
              src={siteMedia("showcase_1-poster.webp")}
              alt=""
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover"
            />
            <span className="absolute inset-0 flex items-center justify-center bg-black/25">
              <span className="w-10 h-10 rounded-full bg-gradient-to-r from-primary to-accent flex items-center justify-center shadow-lg group-hover:scale-110 transition-transform">
                <Play size={16} className="text-white ms-0.5" fill="white" aria-hidden="true" />
              </span>
            </span>
          </button>
        )}
      </div>
      <div className="min-w-0">
        <p className="font-semibold text-white">{t("example.title")}</p>
        <p className="text-sm text-white/70 mt-1">{t("example.caption")}</p>
        {!playing && (
          <button
            type="button"
            onClick={start}
            className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:text-primary/80"
          >
            <Play size={14} aria-hidden="true" />
            {t("example.play")}
          </button>
        )}
      </div>
    </div>
  );
}
