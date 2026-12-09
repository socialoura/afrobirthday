import { createHmac } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import type { Order } from "@/lib/db";
import { formatProductionMessage } from "@/lib/productionMessage";
import type { VoiceoverResult } from "@/lib/voiceover";

const EVENT_TYPE = "afrobirthday.order.paid";
const RETRY_DELAYS_MS = [0, 300, 900];

type MediaState = "ready" | "pending" | "failed" | "not-needed";

function productionMediaUrl(value: string | null | undefined, folder: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.origin !== "https://media.afrobirthday.com" || url.username || url.password) return null;
    const [root, category, filename, extra] = url.pathname.slice(1).split("/");
    if (root !== "orders" || category !== folder || extra !== undefined || !filename || !/^[a-z0-9-]+\.[a-z0-9]+$/i.test(filename)) return null;
    return `${url.origin}${url.pathname}`;
  } catch {
    return null;
  }
}

export async function notifyOpenBotOfPaidOrder(order: Order, details: {
  provider: "Stripe" | "PayPal";
  voiceover: VoiceoverResult;
  voicePending: boolean;
  downloadedMusicUrl: string | null;
  musicPending: boolean;
}): Promise<void> {
  const photo = productionMediaUrl(order.photo_url, "photos");
  const music = productionMediaUrl(details.downloadedMusicUrl || order.music_file_url, "music");
  const voice = productionMediaUrl(details.voiceover.ok ? details.voiceover.url : order.voiceover_url, "voiceover");
  const voiceNotNeeded = !details.voiceover.ok && ["skipped-english", "empty-message"].includes(details.voiceover.reason);
  const voiceState: MediaState = voice ? "ready" : details.voicePending ? "pending" : voiceNotNeeded ? "not-needed" : "failed";
  const musicState: MediaState = music ? "ready" : details.musicPending ? "pending" : order.music_option === "custom" ? "failed" : "not-needed";

  await sendOrderEvent(order.id, "", {
    amount: order.total_local ?? order.total_usd,
    currency: order.total_local == null ? "USD" : (order.currency || "USD").toUpperCase(),
    delivery: order.delivery_method === "express" ? "express" : "standard",
    provider: details.provider,
    country: order.country,
    danceExtended: order.dance_extended,
    media: { photo, music, voice },
    musicState,
    voiceState,
  });
  await sendOrderEvent(order.id, ":production-text", {
    update: "production-text",
    text: formatProductionMessage(order.message),
  });
}

export async function notifyOpenBotOrderMedia(
  orderId: string,
  kind: "music" | "voice",
  mediaUrl: string | null,
  resultId?: string,
): Promise<void> {
  const url = productionMediaUrl(mediaUrl, kind === "voice" ? "voiceover" : "music");
  const state = url ? "ready" : "failed";
  await sendOrderEvent(orderId, `:${kind}:${resultId ?? "late"}:${state}`, {
    update: kind,
    state,
    media: { [kind]: url },
  });
}

async function sendOrderEvent(orderId: string, deliverySuffix: string, data: Record<string, unknown>): Promise<void> {
  const url = process.env.OPENBOT_ORDERS_WEBHOOK_URL?.trim();
  const secret = process.env.OPENBOT_ORDERS_WEBHOOK_SECRET?.trim();
  if (!url && !secret) return;
  if (!url || !secret) {
    console.warn("OpenBot paid-order webhook is only partially configured");
    return;
  }

  const reference = orderId.slice(0, 8);
  // Keep the delivery ID stable across retries, including after a lost response.
  const deliveryId = `${EVENT_TYPE}:${orderId}${deliverySuffix}`;
  const body = JSON.stringify({
    type: EVENT_TYPE,
    data: { reference, ...data },
  });

  let status: number | undefined;
  for (const delay of RETRY_DELAYS_MS) {
    if (delay) await setTimeout(delay);
    const timestamp = String(Math.floor(Date.now() / 1_000));
    const digest = createHmac("sha256", secret)
      .update(`${timestamp}.${deliveryId}.${body}`)
      .digest("hex");

    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-openbot-timestamp": timestamp,
          "x-openbot-delivery-id": deliveryId,
          "x-openbot-signature": `sha256=${digest}`,
        },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(1_800),
      });
      status = response.status;
      if (status === 200 || status === 202) return;
      if (status !== 429 && status < 500) break;
    } catch {
      status = undefined;
    }
  }

  console.warn("OpenBot paid-order notification failed", { reference, status });
}
