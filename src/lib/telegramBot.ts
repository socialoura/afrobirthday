import type { Order } from "@/lib/db";
import type { VoiceoverResult } from "@/lib/voiceover";
import { describeVoiceoverFailure } from "@/lib/voiceover";
import { createUploadToken } from "@/lib/auth";
import { resolveNotificationUrl } from "@/lib/siteUrl";

const TELEGRAM_API = "https://api.telegram.org/bot";

function getBotToken(): string | null {
  return process.env.TELEGRAM_BOT_TOKEN || null;
}

function getChatId(): string | null {
  return process.env.TELEGRAM_CHAT_ID || null;
}


// A paid order's only alert goes through here, and a single dropped request
// used to lose it for good (order D52A192E, 18/11/2026: no alert, late video,
// PayPal dispute). Transient failures are retried, within a budget that still
// fits the 60-second function after the media wait.
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const ATTEMPTS = 3;
const ATTEMPT_TIMEOUT_MS = 12_000;
const RETRY_DELAYS_MS = [1_500, 4_000];

async function telegramRequest(method: string, body: Record<string, unknown>) {
  const token = getBotToken();
  if (!token) return null;

  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    let res: Response | null = null;
    try {
      res = await fetch(`${TELEGRAM_API}${token}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
      });
    } catch {
      console.error(`Telegram ${method} request failed (attempt ${attempt}/${ATTEMPTS})`);
    }
    if (res && (res.ok || !RETRYABLE_STATUS.has(res.status))) {
      if (!res.ok) console.error(`Telegram ${method} failed:`, res.status);
      return res;
    }
    if (res) console.error(`Telegram ${method} failed: ${res.status} (attempt ${attempt}/${ATTEMPTS})`);
    if (attempt === ATTEMPTS) return res;
    let delay = RETRY_DELAYS_MS[attempt - 1];
    if (res?.status === 429) {
      try {
        const retryAfter = Number((await res.clone().json())?.parameters?.retry_after);
        if (retryAfter > 0) delay = Math.min(retryAfter * 1_000, 10_000);
      } catch {
        // Keep the default delay.
      }
    }
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  return null;
}

/**
 * Last resort when the new-order message never reaches Telegram: an email to the
 * shop's own inbox, where the Hermes mail watcher raises it on its own bot.
 */
async function emailNotificationFailure(order: Order, provider: string, amountLabel: string) {
  const shortId = String(order.id).slice(0, 8).toUpperCase();
  console.error(`Telegram new-order notification failed for order ${order.id}`);
  try {
    const { sendEmailWithResend } = await import("@/lib/resend");
    const lines = [
      `La notification Telegram de la commande ${shortId} n'a pas pu être envoyée.`,
      "",
      `Commande : ${order.id}`,
      `Montant : ${amountLabel} (${provider})`,
      `Livraison : ${order.delivery_method === "express" ? "EXPRESS" : "Standard"}`,
      "",
      "La commande est bien payée et enregistrée : traite-la depuis l'admin.",
    ];
    await sendEmailWithResend({
      to: process.env.ORDER_ALERT_EMAIL || "support@afrobirthday.com",
      subject: `⚠️ Notification Telegram ratée — commande ${shortId}`,
      text: lines.join("\n"),
      html: lines.map((line) => (line ? `<p>${escapeHtml(line)}</p>` : "")).join(""),
    });
  } catch (err) {
    console.error(`Telegram fallback email failed for order ${order.id}:`, err);
  }
}

export type TelegramReceipt = { ok: boolean; messageId?: number; threadId?: number; botUsername?: string; chatId?: string | number };

async function telegramReceipt(response: Response | null): Promise<TelegramReceipt> {
  if (!response?.ok) return { ok: false };
  try {
    const data = await response.json();
    if (data.ok !== true || !data.result?.message_id) return { ok: false };
    return { ok: true, messageId: data.result.message_id, threadId: data.result.message_thread_id, botUsername: data.result.from?.username, chatId: data.result.chat?.id };
  } catch { return { ok: false }; }
}

export async function sendTelegramMessage(
  text: string,
  chatId?: string,
  parseMode: "HTML" | "MarkdownV2" = "HTML",
  threadId?: number
) {
  const targetChat = chatId || getChatId();
  if (!targetChat) return { ok: false };

  return telegramReceipt(await telegramRequest("sendMessage", {
    chat_id: targetChat,
    message_thread_id: threadId,
    text,
    parse_mode: parseMode,
    disable_web_page_preview: true,
  }));
}

export async function sendTelegramPhoto(
  photoUrl: string,
  caption: string,
  chatId?: string,
  threadId?: number
) {
  const targetChat = chatId || getChatId();
  if (!targetChat) return;

  await telegramRequest("sendPhoto", {
    chat_id: targetChat,
    message_thread_id: threadId,
    photo: photoUrl,
    caption,
    parse_mode: "HTML",
  });
}

export async function sendTelegramAudio(
  audioUrl: string,
  caption: string,
  chatId?: string,
  threadId?: number
) {
  const targetChat = chatId || getChatId();
  if (!targetChat) return { ok: false };

  return telegramReceipt(await telegramRequest("sendAudio", {
    chat_id: targetChat,
    message_thread_id: threadId,
    audio: audioUrl,
    caption,
    parse_mode: "HTML",
  }));
}

// Only paid-order messages opt in; bot replies and other alerts keep their destination.
function ordersThread() {
  const id = Number(process.env.TELEGRAM_ORDERS_THREAD_ID);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}
export const sendOrderMessage = (text: string) => sendTelegramMessage(text, undefined, "HTML", ordersThread());
export const sendOrderAudio = (url: string, caption: string) => sendTelegramAudio(url, caption, undefined, ordersThread());
const sendOrderPhoto = (url: string, caption: string) => sendTelegramPhoto(url, caption, undefined, ordersThread());

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatOrderAge(createdAt: string): string {
  const diff = Date.now() - new Date(createdAt).getTime();
  const hours = Math.floor(diff / (1000 * 60 * 60));
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}j ${hours % 24}h`;
}

// Standing instructions for the video provider, appended to every customer
// message so the operator forwards one block instead of retyping them per order.
const VIDEO_REMARK = `remark: blue pants   danse
kiss photo`;

export async function sendNewOrderNotification(params: {
  order: Order;
  provider: "Stripe" | "PayPal";
  amountLabel: string;
  voiceover: VoiceoverResult;
  /** Vocal still generating when the notification went out (sent separately). */
  voicePending?: boolean;
  downloadedMusicUrl?: string | null;
  musicPending?: boolean;
  musicFailure?: string;
}) {
  const { order, provider, amountLabel, voiceover, voicePending, downloadedMusicUrl, musicPending, musicFailure } =
    params;
  const voiceoverUrl = voiceover.ok ? voiceover.url : null;
  // Match the recap: a ready download wins, otherwise use the customer's MP3.
  const readyDownloadUrl = downloadedMusicUrl || order.downloaded_music_url;
  const musicUrl = readyDownloadUrl || order.music_file_url;

  const siteUrl = resolveNotificationUrl();
  let uploadLink = "";
  let recapLink = "";
  try {
    const uploadToken = createUploadToken(String(order.id));
    uploadLink = `${siteUrl}/admin/upload/${order.id}?t=${uploadToken}`;
    recapLink = `${siteUrl}/admin/recap/${order.id}?t=${uploadToken}`;
  } catch {
    // Missing secret shouldn't block notification
  }

  const deliveryEmoji = order.delivery_method === "express" ? "⚡" : "📦";
  const deliveryLabel = order.delivery_method === "express" ? "EXPRESS" : "Standard";

  let message = `🎉 <b>Nouvelle commande payée !</b>\n\n`;
  message += `<b>ID:</b> <code>${order.id}</code>\n`;
  message += `<b>Email:</b> ${escapeHtml(order.email)}\n`;
  message += `<b>Montant:</b> ${escapeHtml(amountLabel)}\n`;
  message += `<b>Paiement:</b> ${provider}\n`;
  message += `${deliveryEmoji} <b>Livraison:</b> ${deliveryLabel}\n`;
  message += `<b>Musique:</b> ${order.music_option === "custom" ? "Custom" : "Au choix"}\n`;

  if (order.country) {
    message += `<b>Pays:</b> ${order.country}\n`;
  }

  if (order.music_link) {
    message += `\n🎵 <b>Lien musique :</b>\n${escapeHtml(order.music_link)}\n`;
  }

  if (musicUrl) {
    message += readyDownloadUrl
      ? `✅ MP3 téléchargé\n`
      : `✅ MP3 fourni par le client\n`;
    // Keep a direct link even if Telegram cannot attach the audio.
    message += `${escapeHtml(musicUrl)}\n`;
  } else if (musicPending) {
    message += `⏳ MP3 en cours — le fichier sera envoyé séparément par ce bot.\n`;
  } else if (order.music_option === "custom") {
    message += `⚠️ <b>MP3 MANQUANT</b> — ${escapeHtml(musicFailure || "Aucun fichier ni lien exploitable ; récupération manuelle nécessaire")}\n`;
  }

  // Always report the voiceover outcome. A silently missing line used to be the
  // only symptom when TTS failed, so nobody noticed the vocal was gone.
  if (voiceover.ok) {
    message += `🗣️ Voiceover généré\n`;
  } else if (voiceover.reason === "skipped-english") {
    message += `🇬🇧 Pas de vocal — message jugé anglais\n`;
  } else if (voiceover.reason === "empty-message") {
    message += `🗣️ Pas de vocal — aucun message\n`;
  } else {
    message += `⚠️ <b>Voiceover ÉCHOUÉ</b> — ${escapeHtml(
      describeVoiceoverFailure(voiceover.reason)
    )}\n`;
    if (voiceover.detail) {
      message += `<code>${escapeHtml(voiceover.detail.slice(0, 200))}</code>\n`;
    }
  }

  if (recapLink) {
    message += `\n📦 <b>Tout pour WeChat (récap) :</b>\n${recapLink}\n`;
  }

  if (uploadLink) {
    message += `\n🎬 <b>Uploader la vidéo :</b>\n${uploadLink}\n`;
  }

  // Send main text message
  const receipt = await sendOrderMessage(message);
  if (receipt.ok) console.info("Telegram paid-order receipt", { orderId: order.id, messageId: receipt.messageId, threadId: receipt.threadId });
  if (!receipt.ok) await emailNotificationFailure(order, provider, amountLabel);

  // The customer message goes out on its own so the whole thing can be copied
  // into WeChat in one tap, standing instructions for the video included. It is
  // sent even when there is no message, because the provider needs the remark
  // either way.
  const customerMessage = order.message?.trim();
  await sendOrderMessage(
    customerMessage
      ? `${escapeHtml(customerMessage)}\n${VIDEO_REMARK}`
      : VIDEO_REMARK
  );

  // Send photo if available
  if (order.photo_url) {
    await sendOrderPhoto(
      order.photo_url,
      `🖼️ Photo pour la commande <code>${order.id.slice(0, 8)}</code>`
    );
  }

  // Send voiceover audio if available
  if (voiceoverUrl) {
    await sendOrderAudio(
      voiceoverUrl,
      `🗣️ Voiceover — <code>${order.id.slice(0, 8)}</code>`
    );
  }

  // Send the music whether it came from a link or a customer upload.
  if (musicUrl) {
    await sendOrderAudio(
      musicUrl,
      `🎵 Musique — <code>${order.id.slice(0, 8)}</code>`
    );
  }
}

/** Follow-up for a vocal that was not ready when the order notification left. */
export async function sendLateVoiceoverNotification(
  order: Order,
  voiceover: VoiceoverResult
) {
  const short = order.id.slice(0, 8);
  if (voiceover.ok) {
    await sendOrderAudio(
      voiceover.url,
      `🗣️ Voiceover (arrivé en retard) — <code>${short}</code>`
    );
    return;
  }
  let message = `⚠️ <b>Voiceover ÉCHOUÉ</b> — <code>${short}</code> — ${escapeHtml(
    describeVoiceoverFailure(voiceover.reason)
  )}
`;
  if (voiceover.detail) {
    message += `<code>${escapeHtml(voiceover.detail.slice(0, 200))}</code>
`;
  }
  message += `Relancer : <code>/vocal ${short}</code>`;
  await sendOrderMessage(message);
}

export async function sendOverdueAlerts(overdueOrders: Order[]) {
  if (overdueOrders.length === 0) return;

  let message = `⚠️ <b>COMMANDES EN RETARD (${overdueOrders.length})</b>\n\n`;

  for (const order of overdueOrders) {
    const age = formatOrderAge(order.created_at);
    const isExpress = order.delivery_method === "express";
    const emoji = isExpress ? "🔴" : "🟠";
    const type = isExpress ? "EXPRESS" : "Standard";

    message += `${emoji} <b>${type}</b> — ${age} ago\n`;
    message += `   Email: ${escapeHtml(order.email)}\n`;
    message += `   ID: <code>${order.id.slice(0, 8)}</code>\n\n`;
  }

  message += `💡 Utilise /orders pour voir la queue complète`;

  await sendTelegramMessage(message);
}

export function buildOrdersListMessage(orders: Order[]): string {
  if (orders.length === 0) {
    return "✅ <b>Aucune commande en attente !</b>\n\nToutes les commandes sont livrées 🎉";
  }

  const siteUrl = resolveNotificationUrl();
  let message = `📋 <b>Queue de production (${orders.length})</b>\n\n`;

  for (const order of orders.slice(0, 15)) {
    const age = formatOrderAge(order.created_at);
    const isExpress = order.delivery_method === "express";
    const isOverdue =
      (isExpress && Date.now() - new Date(order.created_at).getTime() > 24 * 60 * 60 * 1000) ||
      (!isExpress && Date.now() - new Date(order.created_at).getTime() > 48 * 60 * 60 * 1000);

    const statusEmoji = isOverdue ? "🔴" : isExpress ? "⚡" : "📦";
    const deliveryLabel = isExpress ? "EXP" : "STD";

    message += `${statusEmoji} <b>${deliveryLabel}</b> | ${age} | ${escapeHtml(order.email)}\n`;

    let uploadLink = "";
    try {
      const uploadToken = createUploadToken(String(order.id));
      uploadLink = `${siteUrl}/admin/upload/${order.id}?t=${uploadToken}`;
    } catch {
      // ignore
    }

    if (uploadLink) {
      message += `   🎬 <a href="${uploadLink}">Upload vidéo</a>\n`;
    }
    message += `\n`;
  }

  if (orders.length > 15) {
    message += `\n... et ${orders.length - 15} autres commandes`;
  }

  return message;
}

// Delivery promise (hours) and the point at which the team is warned that an
// order is about to miss it. 3 of 3 PayPal "not received" disputes in Q3 2026
// followed late deliveries, and the old once-a-day check only fired after
// the deadline. The express warning moved from 16 h to 12 h in Oct 2026: with
// the 16 h warning, 3 of 7 express orders were still delivered late.
const DEADLINE_HOURS = { express: 24, standard: 48 } as const;
const WARN_HOURS = { express: 12, standard: 36 } as const;

function orderAgeHours(order: Order): number {
  return (Date.now() - new Date(order.created_at).getTime()) / 3_600_000;
}

/** 0 = on track, 1 = due soon, 2 = late. */
export function deadlineLevel(order: Order): 0 | 1 | 2 {
  const kind = order.delivery_method === "express" ? "express" : "standard";
  const age = orderAgeHours(order);
  if (age > DEADLINE_HOURS[kind]) return 2;
  if (age >= WARN_HOURS[kind]) return 1;
  return 0;
}

/** One message per order and level, with what is needed to deliver now. */
export async function sendDeadlineAlert(order: Order, level: 1 | 2) {
  const kind = order.delivery_method === "express" ? "express" : "standard";
  const deadline = DEADLINE_HOURS[kind];
  const age = orderAgeHours(order);
  const label = kind === "express" ? "⚡ EXPRESS" : "📦 Standard";

  let message =
    level === 2
      ? `🔴 <b>EN RETARD</b> — ${label} · ${Math.round(age - deadline)} h après l'échéance de ${deadline} h\n`
      : `⏳ <b>Bientôt en retard</b> — ${label} · reste ~${Math.max(1, Math.round(deadline - age))} h (échéance ${deadline} h)\n`;
  message += `<b>ID :</b> <code>${order.id.slice(0, 8)}</code> · ${escapeHtml(order.country ?? "?")} · ${escapeHtml(order.email)}\n`;
  if (order.message?.trim()) message += `<b>Texte :</b> <code>${escapeHtml(order.message.trim())}</code>\n`;

  try {
    const siteUrl = resolveNotificationUrl();
    const token = createUploadToken(String(order.id));
    message += `\n📋 <a href="${siteUrl}/admin/recap/${order.id}?t=${token}">Récap</a>  ·  🎬 <a href="${siteUrl}/admin/upload/${order.id}?t=${token}">Déposer la vidéo</a>`;
  } catch {
    // Missing secret: the alert still goes out without links.
  }

  await sendTelegramMessage(message);
}

export function getOverdueOrders(orders: Order[]): Order[] {
  return orders.filter((order) => {
    if (order.status !== "paid") return false;
    if (order.order_status === "completed" || order.order_status === "cancelled") return false;
    if (order.final_video_url) return false;
    return deadlineLevel(order) === 2;
  });
}

export function getPendingOrders(orders: Order[]): Order[] {
  return orders
    .filter((order) => {
      if (order.status !== "paid") return false;
      if (order.order_status === "completed" || order.order_status === "cancelled") return false;
      if (order.final_video_url) return false;
      return true;
    })
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
}
