"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import FusionVideoDialog, { type FusionClip } from "@/components/FusionVideoDialog";
import { publicVideoExamples } from "@/lib/publicVideoExamples";

const shortcuts = [
  { key: "birthdays", icon: "🎂", id: 1 },
  { key: "sixty", icon: "🎉", id: 3 },
  { key: "company", icon: "🎊", id: 4 },
] as const;

export default function ReactionReelsSection() {
  const t = useTranslations("FusionReactions");
  const media = useTranslations("ProductShowcase");
  const track = useRef<HTMLDivElement>(null);
  const [clip, setClip] = useState<FusionClip | null>(null);

  function scroll(direction: -1 | 1) {
    const list = track.current;
    if (!list) return;
    const readingDirection = getComputedStyle(list).direction === "rtl" ? -1 : 1;
    list.scrollBy({ left: direction * readingDirection * list.clientWidth * .72 });
  }

  function jumpTo(id: number) {
    const card = track.current?.querySelector<HTMLButtonElement>(`[data-reaction-id="${id}"]`);
    card?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: "nearest", inline: "center" });
  }

  return (
    <section id="showcase" className="fusion-reactions" aria-labelledby="fusion-reactions-title">
      <div className="fusion-reactions-intro">
        <h2 id="fusion-reactions-title">{t("intro")}</h2>
        <div className="fusion-reaction-shortcuts">
          {shortcuts.map(({ key, icon, id }) => (
            <button key={key} type="button" onClick={() => jumpTo(id)}>
              <span aria-hidden="true">{icon}</span> {t(key)}
            </button>
          ))}
        </div>
      </div>
      <div className="fusion-reaction-art" aria-hidden="true">
        <Image className="fusion-reaction-arrow" src="/fusion/reactions/tears-of-joy.webp" width={256} height={96} alt="" unoptimized />
        <Image className="fusion-reaction-confetti" src="/fusion/reactions/confetti.svg" width={456} height={74} alt="" unoptimized />
      </div>
      <div className="fusion-reaction-strip">
        <div ref={track} className="fusion-reaction-track" tabIndex={0} aria-label={t("track")}>
          {publicVideoExamples.map((video) => {
            const title = media(video.title);
            const poster = `/fusion/reactions/afrobirthday-${video.id}.webp`;
            return (
              <button
                key={video.id}
                data-reaction-id={video.id}
                className="fusion-reaction-card"
                type="button"
                aria-label={media("aria.play", { title })}
                onClick={() => setClip({ id: String(video.id), title, poster: video.poster, src: video.src })}
              >
                <Image src={poster} alt="" fill sizes="(min-width: 1000px) 248px, 174px" />
                <span className="fusion-reaction-play" aria-hidden="true" />
              </button>
            );
          })}
        </div>
        <button type="button" className="fusion-reaction-scroll fusion-reaction-prev" aria-label={t("previous")} onClick={() => scroll(-1)}><ChevronLeft aria-hidden="true" /></button>
        <button type="button" className="fusion-reaction-scroll fusion-reaction-next" aria-label={t("next")} onClick={() => scroll(1)}><ChevronRight aria-hidden="true" /></button>
      </div>
      <FusionVideoDialog clip={clip} location="reaction_reels" onClose={() => setClip(null)} />
    </section>
  );
}
