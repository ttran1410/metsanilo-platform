import Link from "next/link";
import { ArrowLeft, Compass } from "lucide-react";
import type { Look } from "../look";

const text = {
  fi: { eyebrow: "404 · SIVUA EI LÖYTYNYT", title: "Etsimääsi sivua ei löytynyt", text: "Sivu saattaa olla siirretty, poistettu tai tilapäisesti pois käytöstä.", home: "Palaa etusivulle" },
  en: { eyebrow: "404 · PAGE NOT FOUND", title: "We couldn't find that page", text: "The page may have moved, been removed, or be temporarily unavailable.", home: "Return to homepage" },
  outside: { eyebrow: "404 · NOT FOUND", title: "Page not found", text: "The page you requested could not be located on Metsänilo. It may have moved or is temporarily unavailable.", home: "Return to storefront" },
};

export const NotFoundPage: Look["NotFoundPage"] = ({ theme, locale }) => {
  const copy = text[locale ?? "outside"];
  const button = "w-full text-xs font-bold py-3 px-6 rounded-xl";
  const row = "text-center flex items-center justify-center gap-2";
  return (
    <main
      className="storefront min-h-screen bg-[#FAF8F5] flex flex-col items-center justify-center p-6 text-center"
      data-theme={theme}
    >
      <div className="max-w-md w-full card p-8 border border-line shadow-lg bg-surface rounded-3xl flex flex-col items-center gap-5 animate-in fade-in zoom-in-95">
        {/* Brand Logo & Mark */}
        <div className="flex items-center gap-2">
          <span className="brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <strong className="text-xl font-bold tracking-wider text-ink">METSÄNILO</strong>
        </div>

        <div className="w-16 h-16 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-primary">
          <Compass className="w-8 h-8 stroke-[1.5]" />
        </div>

        <div className="space-y-2">
          <span className="text-xs font-bold uppercase tracking-widest text-primary block">
            {copy.eyebrow}
          </span>
          <h1 className="text-2xl font-bold text-ink">
            {copy.title}
          </h1>
          <p className="text-xs muted leading-relaxed">
            {copy.text}
          </p>
        </div>

        <div className={`pt-3 w-full border-t border-line${locale ? " flex flex-col gap-2" : ""}`}>
          {locale && (
            <Link href={`/${locale}/reserve`} className={`btn ${button} shadow-sm ${row}`}>
              <span>{locale === "fi" ? "Varaa marjoja" : "Reserve berries"}</span>
            </Link>
          )}
          <Link href={`/${locale ?? "fi"}`} className={locale ? `btn btn-secondary ${button} ${row}` : `btn ${button} shadow-sm ${row}`}>
            <ArrowLeft className="w-4 h-4" />
            <span>{copy.home}</span>
          </Link>
        </div>
      </div>
    </main>
  );
};
