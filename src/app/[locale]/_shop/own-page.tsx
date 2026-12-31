"use client";

import { useState } from "react";
import Link from "next/link";
import type { Locale } from "@/lib/format";
import { orderWords } from "./order-words";

/** After sending: the reservation's own page (#1220), shared by every look. `path` is private, so it is shown to this customer only. */
export function OwnPage({ locale, path, styles, heading: Heading = "h2", id = "own-page", onOpen }: {
  locale: Locale; path: string; styles: Record<"main" | "button" | "second" | "status", string>;
  /** For the chat, which can be open over a page that has its own (#1210). */
  heading?: "h2" | "h4"; id?: string; onOpen?: (event: { currentTarget: HTMLAnchorElement }) => void;
}) {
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

  return <section className={styles.main} aria-labelledby={id}>
    <Heading id={id}>{t.ownPage}</Heading>
    <p>{t.ownPageText}</p>
    <Link className={styles.button} href={path} prefetch={false} onClick={onOpen}>{t.openPage}</Link>
    <button type="button" className={styles.second} onClick={() => void send()}>{t.sendLink}</button>
    <p className={styles.status} role="status">{status}</p>
  </section>;
}
