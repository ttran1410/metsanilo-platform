"use client";

import { useState } from "react";
import type { Locale } from "@/lib/format";

const text = {
  fi: { label: "Ulkoasun kokeilu", trying: "Kokeilet ulkoasua", note: "Asiakkaat eivät näe sitä vielä. Varaukset ovat oikeita.", stop: "Lopeta kokeilu", stopping: "Lopetetaan…", failed: "Kokeilu ei loppunut. Tarkista yhteys ja yritä uudelleen." },
  en: { label: "Trying a look", trying: "You are trying the look", note: "Customers do not see it yet. Reservations are real.", stop: "Stop trying", stopping: "Stopping…", failed: "The try-out did not stop. Check the connection and try again." },
} as const;

/** Only staff who may change the look get it. It has its own styles, so customers load none for it and every look shows it the same. */
export function TryingBar({ name, locale }: { name: string; locale: Locale }) {
  const [state, setState] = useState<"trying" | "stopping" | "failed">("trying");
  const copy = text[locale];
  async function stop() {
    if (state === "stopping") return;
    setState("stopping");
    try {
      // Also after a refusal: without the right the page shows the live shop again.
      const answer = await fetch("/api/admin/storefront-theme/try", { method: "DELETE" });
      if (answer.status >= 500) return setState("failed");
      window.location.reload();
    } catch {
      setState("failed");
    }
  }
  return <aside aria-label={copy.label} lang={locale} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "12px 24px", padding: "12px 20px", background: "#141a17", color: "#fff", fontFamily: "system-ui, sans-serif", fontSize: "1.0625rem", lineHeight: 1.4 }}>
    <p style={{ flex: "1 1 18rem", margin: 0 }}><strong>{copy.trying} {name}.</strong> {copy.note}{" "}<span role="alert">{state === "failed" && copy.failed}</span></p>
    <button type="button" onClick={() => void stop()} aria-disabled={state === "stopping" || undefined} style={{ minHeight: 48, padding: "8px 18px", border: "1px solid #fff", borderRadius: 10, background: "transparent", color: "inherit", font: "inherit", fontWeight: 650, cursor: "pointer", outlineColor: "#fff" }}>{state === "stopping" ? copy.stopping : copy.stop}</button>
  </aside>;
}
