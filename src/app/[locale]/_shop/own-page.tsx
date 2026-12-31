"use client";

import { useState } from "react";
import Link from "next/link";
import type { Locale } from "@/lib/format";
import { orderWords } from "./order-words";

/** After sending: the reservation's own page (#1220), shared by every look. `path` is private, so it is shown to this customer only. */
export function OwnPage({ locale, path, styles }: { locale: Locale; path: string; styles: Record<"main" | "button" | "second" | "status", string> }) {
  const t = orderWords[locale];
  const [status, setStatus] = useState("");

  async function send() {
    const url = `${window.location.origin}${path}`;
    setStatus("");
    // Computers have a share menu too, but there a copied link is what helps.
    if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
      try {
        return await navigator.share({ title: `${t.pageTitle} | METSÄNILO`, url });
      } catch (error) {
        // They closed the menu.
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setStatus(t.linkCopied);
    } catch {
      setStatus(t.linkNotCopied);
    }
  }

  return <section className={styles.main} aria-labelledby="own-page">
    <h2 id="own-page">{t.ownPage}</h2>
    <p>{t.ownPageText}</p>
    <Link className={styles.button} href={path} prefetch={false}>{t.openPage}</Link>
    <button type="button" className={styles.second} onClick={() => void send()}>{t.sendLink}</button>
    <p className={styles.status} role="status">{status}</p>
  </section>;
}
