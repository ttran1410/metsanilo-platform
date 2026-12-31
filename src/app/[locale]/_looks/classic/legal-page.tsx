import Link from "next/link";
import { formatStorefrontDate } from "@/lib/format";
import type { LegalParts } from "../look";

/** The frame of the privacy notice and the Cookies page. */
const Page: LegalParts["Page"] = ({ locale, theme, title, updated, switchHref, other, children }) => {
  const fi = locale === "fi";
  const button = "btn btn-secondary rounded-full font-bold px-6 py-2.5";
  return (
    <main className="storefront min-h-screen py-10 md:py-16" data-theme={theme}>
      <article className="shell max-w-3xl bg-[var(--store-surface)] border border-[var(--store-line)] rounded-2xl p-6 md:p-12 shadow-sm space-y-8 text-[var(--store-ink)]">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-6 border-b border-[var(--store-line)]">
          <div className="min-w-0">
            <p className="text-sm font-bold uppercase tracking-[.2em] text-[var(--moss)]">METSÄNILO</p>
            <h1 className="mt-2 text-3xl md:text-4xl font-serif font-semibold tracking-tight wrap-anywhere">{title}</h1>
            <p className="mt-1 text-base text-[var(--store-muted)]">{fi ? "Päivitetty" : "Updated"} {formatStorefrontDate(updated, locale)}</p>
          </div>
          <Link className={button} href={switchHref} hrefLang={fi ? "en" : "fi"}>{fi ? "English" : "Suomeksi"}</Link>
        </div>
        <div className="space-y-8 text-lg leading-relaxed">{children}</div>
        <nav className="pt-6 border-t border-[var(--store-line)] flex flex-wrap gap-3" aria-label={fi ? "Muut sivut" : "Other pages"}>
          <Link className={button} href={`/${locale}`}>{fi ? "Etusivulle" : "To home"}</Link>
          <Link className={button} href={other.href}>{other.label}</Link>
          <Link className="btn btn-accent rounded-full font-bold px-6 py-2.5" href={`/${locale}/reserve`}>{fi ? "Varaa marjoja" : "Reserve berries"}</Link>
        </nav>
      </article>
    </main>
  );
};

const Section: LegalParts["Section"] = ({ id, heading, children }) => <section className="space-y-2" id={id}><h2 className="text-xl md:text-2xl font-serif font-bold text-[var(--forest)]">{heading}</h2>{children}</section>;

export const legal: LegalParts = {
  Page, Section,
  linkClass: "font-bold underline underline-offset-4 wrap-anywhere text-[var(--forest)]",
  noteClass: "border-l-4 border-[var(--store-fill)] bg-[var(--store-primary-soft)] p-4",
  quietClass: "text-[var(--store-muted)]",
};
