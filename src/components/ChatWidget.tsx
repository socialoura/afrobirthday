"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ChevronRight, Clock, Gift, MessageSquare, Package, Pencil, Send, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { ANALYTICS_EVENTS, captureEvent } from "@/lib/analyticsEvents";
import { STICKY_CTA_VISIBILITY_EVENT, type StickyCtaVisibilityDetail } from "@/lib/events";
import "../app/fusion-support.css";

const topics = [
  { id: "order", Icon: Package },
  { id: "change", Icon: Pencil },
  { id: "delivery", Icon: Clock },
  { id: "gift", Icon: Gift },
] as const;
type Topic = "general" | (typeof topics)[number]["id"];
type Message = { direction: "support" | "customer"; body: string };

export default function ChatWidget() {
  const t = useTranslations("Chat");
  const c = useTranslations("FusionSupport");
  const [isOpen, setIsOpen] = useState(false);
  const [screen, setScreen] = useState<"home" | "email" | "thread">("home");
  const [topic, setTopic] = useState<Topic>("general");
  const [email, setEmail] = useState("");
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  const [stickyCtaVisible, setStickyCtaVisible] = useState(false);
  const [overlapsCta, setOverlapsCta] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const composer = useRef<HTMLInputElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const lifted = stickyCtaVisible || overlapsCta;

  useEffect(() => {
    const handler = (e: Event) => {
      setStickyCtaVisible((e as CustomEvent<StickyCtaVisibilityDetail>).detail?.visible ?? false);
    };
    window.addEventListener(STICKY_CTA_VISIBILITY_EVENT, handler);
    return () => window.removeEventListener(STICKY_CTA_VISIBILITY_EVENT, handler);
  }, []);

  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const box = trigger.current?.getBoundingClientRect();
      if (!box) return;
      const margin = 16;
      const bottom = window.innerHeight - margin;
      const top = bottom - box.height;
      setOverlapsCta(Array.from(document.querySelectorAll<HTMLElement>("[data-cta-avoid]")).some((el) => {
        const r = el.getBoundingClientRect();
        return r.height > 0 && r.bottom > top && r.top < bottom && r.right > box.left && r.left < box.right;
      }));
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    measure();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const field = screen === "email" ? emailInput.current : screen === "thread" ? composer.current : dismiss.current;
    field?.focus();
  }, [isOpen, screen]);

  useEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [screen, messages, error]);

  const close = useCallback(() => {
    setIsOpen(false);
    trigger.current?.focus();
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector('dialog[open], [aria-modal="true"]')) {
        close();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, close]);

  function choose(next: Topic) {
    if (sending) return;
    if (next === topic && messages.length) {
      setScreen("thread");
      return;
    }
    setTopic(next);
    setMessages([]);
    setDraft("");
    setError(false);
    setScreen("email");
  }

  function begin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setEmail(email.trim());
    setMessages([{ direction: "support", body: c("welcomeMessage") }]);
    setScreen("thread");
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = draft.trim();
    if (!message || sending) return;
    setSending(true);
    setError(false);
    let status: number | undefined;
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, topic, message }),
      });
      status = response.status;
      if (!response.ok) throw new Error("Unable to send support message");
      captureEvent(ANALYTICS_EVENTS.SUPPORT_SEND_RESULT, { topic, outcome: "sent", http_status: status });
      setMessages((previous) => [
        ...previous,
        { direction: "customer", body: message },
        { direction: "support", body: c("sent") },
      ]);
      setDraft("");
    } catch {
      captureEvent(ANALYTICS_EVENTS.SUPPORT_SEND_RESULT, { topic, outcome: "failed", http_status: status });
      setError(true);
    } finally {
      setSending(false);
      requestAnimationFrame(() => composer.current?.focus());
    }
  }

  return (
    <div className={cn("fusion-support", lifted && "fusion-support-lifted")}>
      {isOpen && (
        <div className="fusion-support-panel ph-no-capture" data-ph-no-capture id="fusion-support-panel" role="dialog" aria-label={t("title")}>
          <header className={cn("fusion-support-header", screen !== "home" && "fusion-support-header-compact")}>
            <div className="fusion-support-heading">
              {screen !== "home" && (
                <button type="button" aria-label={c("back")} onClick={() => setScreen("home")} disabled={sending}>
                  <ArrowLeft size={19} aria-hidden="true" />
                </button>
              )}
              <div><strong>AfroBirthday</strong><small>{c("support")}</small></div>
              <button ref={dismiss} type="button" onClick={close} aria-label={t("close")}><X size={19} aria-hidden="true" /></button>
            </div>
            {screen === "home" && <><h2>{c("greeting")}</h2><p>{c("help")}</p></>}
          </header>

          {screen === "home" && (
            <div className="fusion-support-home">
              <button type="button" className="fusion-support-start" onClick={() => choose("general")}>
                <span className="fusion-support-topic-icon"><MessageSquare size={18} aria-hidden="true" /></span>
                <span><strong>{c("start")}</strong><small>{c("replyByEmail")}</small></span><ChevronRight size={18} aria-hidden="true" />
              </button>
              <h3>{c("topics")}</h3>
              <div className="fusion-support-topics">
                {topics.map(({ id, Icon }) => (
                  <button type="button" key={id} onClick={() => choose(id)}>
                    <span className="fusion-support-topic-icon"><Icon size={17} aria-hidden="true" /></span>
                    <span>{c(id)}</span><ChevronRight size={17} aria-hidden="true" />
                  </button>
                ))}
              </div>
              <a className="fusion-support-email-link" href="mailto:support@afrobirthday.com">{t("emailCta")}</a>
            </div>
          )}

          {screen === "email" && (
            <form className="fusion-support-identify" onSubmit={begin}>
              <h3>{c("emailTitle")}</h3>
              <p>{c("emailHelp")}</p>
              <label htmlFor="fusion-support-email">{c("emailLabel")}</label>
              <input id="fusion-support-email" ref={emailInput} type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} />
              <button className="fusion-support-primary" type="submit">{c("continue")}</button>
            </form>
          )}

          {screen === "thread" && (
            <>
              <div className="fusion-support-thread" ref={thread} role="log" aria-label={c("start")} aria-live="polite">
                {messages.map(({ direction, body }, index) => <p key={index} className={`fusion-support-message fusion-support-message-${direction}`}>{body}</p>)}
                {sending && <p className="fusion-support-sending">{c("sending")}</p>}
                {error && <p role="alert" className="fusion-support-error">{c("failed")}</p>}
              </div>
              <form className="fusion-support-composer" onSubmit={send}>
                <input ref={composer} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={c("message")} aria-label={c("message")} maxLength={1600} disabled={sending} required />
                <button type="submit" disabled={sending || !draft.trim()} aria-label={c("send")}><Send size={17} aria-hidden="true" /></button>
              </form>
            </>
          )}
        </div>
      )}
      <button ref={trigger} data-fusion-chat-trigger className="fusion-support-trigger" type="button"
        aria-label={isOpen ? t("close") : t("open")} aria-haspopup="dialog" aria-expanded={isOpen}
        aria-controls={isOpen ? "fusion-support-panel" : undefined}
        onClick={() => {
          if (isOpen) close();
          else {
            captureEvent(ANALYTICS_EVENTS.SUPPORT_OPENED);
            setIsOpen(true);
          }
        }}>
        {isOpen ? <X size={22} aria-hidden="true" /> : <MessageSquare size={23} aria-hidden="true" />}
      </button>
    </div>
  );
}
