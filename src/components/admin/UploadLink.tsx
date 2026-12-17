"use client";

import { useEffect, useRef, useState } from "react";

type Props = { orderId: string; headers: Record<string, string> };

export function UploadLink({ orderId, headers }: Props) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [manual, setManual] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function copyLink() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setNotice("");
    setManual("");
    try {
      const res = await fetch("/api/admin/orders/upload-link", {
        method: "POST", headers, body: JSON.stringify({ orderId }),
        signal: controller.signal, cache: "no-store", redirect: "error",
      });
      if (res.status === 401) return setNotice("Session expirée. Reconnecte-toi.");
      if (res.status === 409) return setNotice("Commande indisponible pour un nouveau dépôt. Actualise la fiche.");
      if (!res.ok) throw new Error();
      const { path } = await res.json();
      if (typeof path !== "string" || !path.startsWith(`/admin/upload/${orderId}?t=`)) throw new Error();
      if (controller.signal.aborted) return;
      const url = window.location.origin + path;
      try {
        await navigator.clipboard.writeText(url);
        setNotice(`Lien copié · #${orderId.slice(0, 8)}`);
      } catch {
        setManual(url);
        setNotice("Copie automatique indisponible. Sélectionne le lien et copie-le.");
      }
    } catch {
      if (!controller.signal.aborted) setNotice("Impossible de générer le lien. Réessaie plus tard.");
    } finally {
      active.current = null;
      setBusy(false);
    }
  }

  return (
    <div className="mb-4 space-y-2">
      <button type="button" disabled={busy} onClick={copyLink}
        className="rounded-lg border border-orange-400/50 px-3 py-2 text-sm text-orange-300 hover:bg-orange-400/10 disabled:opacity-60">
        {busy ? "Création du lien…" : "Copier le lien d’upload"}
      </button>
      <p className="text-xs text-white/70">Privé · dépôt et envoi sans connexion pendant 14 jours. Ne pas transmettre au client.</p>
      <p role="status" className="text-sm text-white empty:hidden">{notice}</p>
      {manual && <input type="text" readOnly aria-label="Lien privé d’upload" autoComplete="off"
        className="w-full rounded bg-black/40 p-2 text-sm text-white" value={manual}
        onFocus={e => e.currentTarget.select()} onClick={e => e.currentTarget.select()} />}
    </div>
  );
}
