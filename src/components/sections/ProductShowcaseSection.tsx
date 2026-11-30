"use client";

import { useState } from "react";
import Image from "next/image";
import { Play } from "lucide-react";
import { useTranslations } from "next-intl";
import FusionVideoDialog, { type FusionClip } from "@/components/FusionVideoDialog";
import { publicVideoExamples } from "@/lib/publicVideoExamples";

export default function ProductShowcaseSection() {
  const t = useTranslations("ProductShowcase");
  const [clip, setClip] = useState<FusionClip | null>(null);

  return (
    <section id="showcase" className="fusion-gallery">
      <div className="section-container">
        <header className="fusion-section-heading">
          <h2 className="heading-2">{t("title")}</h2>
          <p>{t("referenceSubtitle")}</p>
        </header>
        <div className="fusion-gallery-grid">
          {publicVideoExamples.map((video) => (
            <button
              key={video.id}
              type="button"
              className="fusion-gallery-card"
              aria-label={t("aria.play", { title: t(video.title) })}
              onClick={() => setClip({
                id: String(video.id),
                title: t(video.title),
                poster: video.poster,
                src: video.src,
                description: video.id === 2 ? t("personalization") : undefined,
              })}
            >
              <span className="fusion-gallery-image">
                <Image src={video.poster} alt="" fill sizes="(max-width: 640px) 50vw, 25vw" />
                <span className="fusion-gallery-play"><Play size={16} aria-hidden="true" /></span>
              </span>
              <span className="fusion-gallery-description">
                <strong>{t(video.title)}</strong>
              </span>
            </button>
          ))}
        </div>
        <FusionVideoDialog clip={clip} location="gallery" onClose={() => setClip(null)} />
      </div>
    </section>
  );
}
