"use client";

import { Play } from "lucide-react";
import HeroPrice from "@/components/sections/hero/HeroPrice";
import OrderCtaLink from "@/components/OrderCtaLink";
import { siteMedia } from "@/lib/siteMedia";
import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { trackPreviewPlayback } from "@/lib/videoAnalytics";

export default function HeroSection() {
  const t = useTranslations("Hero");
  const [playing, setPlaying] = useState(false);
  const video = useRef<HTMLVideoElement>(null);

  return (
    <section className="fusion-hero">
      <div className="section-container">
        <div className="fusion-hero-copy">
          <span className="fusion-hero-decoration" aria-hidden="true"><span>✦</span><b>♥</b><span>✧</span></span>
          <h1 className="font-display"><span>{t("title1")}</span> <span>{t("title2")}</span></h1>
          <p>{t("referenceSubtitle")}</p>
          <HeroPrice prominent />
          <div className="fusion-actions">
            <a className="btn-secondary" href="#showcase">{t("ctaWatch")}</a>
            <OrderCtaLink id="hero-cta" className="btn-primary" location="hero">{t("ctaOrder")}</OrderCtaLink>
          </div>
          <ul className="fusion-hero-facts">
            <li>{t("trust.delivery")}</li>
            <li>{t("expressOption")}</li>
            <li>{t("paymentOptions")}</li>
          </ul>
        </div>
        <div className="fusion-hero-media">
          <video
            ref={video}
            controls={playing}
            playsInline
            preload="none"
            poster="/fusion/hero-poster.webp"
            src={siteMedia("blessing_video_principal.mp4")}
            aria-label={t("playPreview")}
            onPlaying={(event) => trackPreviewPlayback(event.currentTarget, "hero", "principal")}
            onPlay={() => {
              setPlaying(true);
              video.current?.focus({ preventScroll: true });
            }}
          />
          {!playing && (
            <button
              className="fusion-hero-play"
              type="button"
              aria-label={t("playPreview")}
              onClick={() => {
                video.current?.play().catch(() => setPlaying(true));
              }}
            >
              <Play size={26} fill="currentColor" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
