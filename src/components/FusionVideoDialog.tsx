"use client";

import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { ANALYTICS_EVENTS, captureEvent } from "@/lib/analyticsEvents";

export type FusionClip = {
  title: string;
  src: string;
  poster: string;
  description?: string;
};

export default function FusionVideoDialog({ clip, onClose }: {
  clip: FusionClip | null;
  onClose: () => void;
}) {
  const t = useTranslations("ProductShowcase");
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const player = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!clip || dialog.current?.open) return;
    document.querySelector<HTMLVideoElement>(".fusion-hero-media video")?.pause();
    dialog.current?.showModal();
    captureEvent(ANALYTICS_EVENTS.SHOWCASE_VIDEO_PLAYED, { title: clip.title });
    player.current?.play().catch(() => {});
  }, [clip]);

  return (
    <dialog
      ref={dialog}
      className="fusion-gallery-dialog"
      aria-labelledby={title}
      onClose={() => {
        player.current?.pause();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
    >
      {clip && (
        <div className="fusion-gallery-dialog-inner">
          <div className="fusion-gallery-dialog-header">
            <h3 id={title}>{clip.title}</h3>
            <button type="button" aria-label={t("aria.close")} onClick={() => dialog.current?.close()}>
              <X size={21} aria-hidden="true" />
            </button>
          </div>
          {clip.description && <p className="fusion-gallery-detail">{clip.description}</p>}
          <video ref={player} src={clip.src} poster={clip.poster} controls playsInline aria-label={clip.title} />
        </div>
      )}
    </dialog>
  );
}
