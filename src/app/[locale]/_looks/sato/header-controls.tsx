"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { Locale } from "@/lib/format";
import { keepStepForOtherLanguage } from "../../_shop/use-reservation-steps";

/** The same page in the other language. `href` is its address when more than the language differs. A reservation goes on from the same step, in the place of this page in the history. */
export function LanguageLink({ locale, href }: { locale: Locale; href?: string }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const other = locale === "fi" ? "en" : "fi";
  const berry = new URLSearchParams(["product", "package"].flatMap((name) => { const value = search.get(name); return value ? [[name, value]] : []; })).toString();
  const reserving = pathname.endsWith("/reserve");
  // A page that does not exist can be outside both.
  const page = href ? href : /^\/(fi|en)(\/|$)/.test(pathname) ? pathname.replace(/^\/(fi|en)/, `/${other}`) : `/${other}`;
  return <Link className="sato-language" href={`${page}${berry && `?${berry}`}`} replace={reserving} prefetch={false} scroll={!reserving} hrefLang={other} lang={other} onClick={() => { if (reserving) keepStepForOtherLanguage(); }}>{locale === "fi" ? "English" : "Suomeksi"}</Link>;
}

/** Opens in place, so nothing is covered. */
export function PhoneMenu({ locale, label, children }: { locale: Locale; label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const words = locale === "fi" ? { open: "Valikko", close: "Sulje" } : { open: "Menu", close: "Close" };
  return <>
    <button type="button" className="sato-menu-button" aria-expanded={open} aria-controls="sato-menu" onClick={() => setOpen(!open)}>{open ? words.close : words.open}</button>
    <nav className="sato-menu" id="sato-menu" aria-label={label} hidden={!open} onClick={(event) => { if (event.target instanceof HTMLAnchorElement) setOpen(false); }}>{children}</nav>
  </>;
}
