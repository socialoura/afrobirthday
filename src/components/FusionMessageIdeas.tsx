"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import type { GuideMessageGroup } from "@/lib/fusionGuides";

export default function FusionMessageIdeas({ ideas }: { ideas: GuideMessageGroup[] }) {
  const t = useTranslations("GuideUI");
  const [status, setStatus] = useState<{ message: string; text: string }>();
  const [ready, setReady] = useState(false);

  useEffect(() => setReady(true), []);

  async function copy(message: string, button: HTMLButtonElement) {
    try {
      await navigator.clipboard.writeText(message);
      setStatus({ message, text: t("copied") });
    } catch {
      const paragraph = button.parentElement?.querySelector("p");
      const selection = window.getSelection();
      if (!paragraph || !selection) return;
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      selection.removeAllRanges();
      selection.addRange(range);
      setStatus({ message, text: t("selected") });
    }
  }

  return (
    <section className="section-container fusion-guide-messages" aria-label={t("messages")}>
      {ideas.map(({ label, messages }) => (
        <div key={label}>
          <h2>{label}</h2>
          <ul role="list">
            {messages.map((message) => (
              <li key={message}>
                <p>{message}</p>
                <button type="button" className="btn-secondary" disabled={!ready} onClick={(event) => void copy(message, event.currentTarget)}>
                  {status?.message === message ? status.text : t("copy")}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <span className="sr-only" role="status">{status?.text}</span>
    </section>
  );
}
