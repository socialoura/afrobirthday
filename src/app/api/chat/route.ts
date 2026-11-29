import { NextResponse } from "next/server";
import { z } from "zod";
import { sendEmailWithResend } from "@/lib/resend";

const topics = {
  general: "Question générale",
  order: "Suivre une commande",
  change: "Modifier une commande",
  delivery: "Livraison et délais",
  gift: "Préparer un cadeau",
} as const;

const contact = z.object({
  email: z.string().trim().email().max(254),
  topic: z.enum(["general", "order", "change", "delivery", "gift"]),
  message: z.string().trim().min(1).max(1600),
});
const attempts = new Map<string, { count: number; until: number }>();

function takeAttempt(key: string) {
  const now = Date.now();
  for (const [id, entry] of attempts) if (entry.until <= now) attempts.delete(id);
  const entry = attempts.get(key);
  if (entry) return ++entry.count <= 8;
  attempts.set(key, { count: 1, until: now + 60_000 });
  return true;
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = contact.safeParse(body);
  if (!parsed.success) return NextResponse.json({ ok: false }, { status: 400 });

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || parsed.data.email.toLowerCase();
  if (!takeAttempt(ip)) return NextResponse.json({ ok: false }, { status: 429, headers: { "Retry-After": "60" } });
  const { email, topic, message } = parsed.data;
  const text = `${topics[topic]}\n${message}`;
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  try {
    await sendEmailWithResend({
      to: process.env.SUPPORT_CHAT_INBOX || "support@afrobirthday.com",
      replyTo: email,
      subject: `Chat AfroBirthday — ${topics[topic]}`,
      text,
      html: `<p>${escaped.replace(/\r?\n/g, "<br>")}</p>`,
    });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
