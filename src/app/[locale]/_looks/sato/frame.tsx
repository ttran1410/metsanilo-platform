import type { ReactNode } from "react";
import Link from "next/link";
import { formatPhone } from "@/domain/phone-number";
import type { Locale } from "@/lib/format";
import type { ShopInfo } from "../../_shop/load";
import { pickerPagePath, pickerWords } from "../../_shop/picker-words";
import { LocaleDocument } from "../../_shop/locale-document";
import { LanguageLink, PhoneMenu } from "./header-controls";
import { ChatPlace } from "../../_shop/chat-place";
import { ChatButton, ChatHost } from "./chat";
import { LegalLinks } from "./contact";

const words = {
  fi: { home: "Etusivu", reserve: "Varaa marjoja", how: "Miten toimii", reviews: "Arvostelut", about: "Meistä", menu: "Päävalikko", footer: "Alatunnisteen valikko", slogan: "Satakunnan metsästä pöytään", season: "Kausi" },
  en: { home: "Home", reserve: "Reserve berries", how: "How it works", reviews: "Reviews", about: "About us", menu: "Main navigation", footer: "Footer links", slogan: "From Satakunta forest to table", season: "Season" },
} satisfies Record<Locale, Record<string, string>>;

type PageKey = "home" | "reserve" | "how" | "reviews" | "about";

/** The pages that staff show, in the order of the menu. */
function pagesOf(shop: ShopInfo, locale: Locale) {
  const t = words[locale];
  return [
    { key: "home", label: t.home, href: `/${locale}`, shown: true },
    { key: "reserve", label: t.reserve, href: `/${locale}/reserve`, shown: true },
    { key: "how", label: t.how, href: `/${locale}/how-it-works`, shown: shop.howItWorksVisible },
    { key: "reviews", label: t.reviews, href: `/${locale}/reviews`, shown: shop.reviewsVisible },
    { key: "about", label: t.about, href: `/${locale}/about`, shown: shop.aboutUsVisible },
  ].filter(({ shown }) => shown);
}

function Links({ shop, locale, current }: { shop: ShopInfo; locale: Locale; current?: PageKey }) {
  return pagesOf(shop, locale).map(({ key, label, href }) => <Link key={key} href={href} prefetch={false} aria-current={key === current ? "page" : undefined}>{label}</Link>);
}

/** Only at the bottom, so that customers still see "Reserve" first at the top (#1186). */
const PickerLink = ({ shop, locale }: { shop: ShopInfo; locale: Locale }) => shop.pickersVisible ? <Link href={pickerPagePath(locale)} prefetch={false}>{pickerWords[locale].link}</Link> : null;

/** The top of a page and its colours. `current` is the page itself in the menu, `otherLanguage` its address in the other language when only that differs. */
export function Frame({ shop, locale, theme, current, otherLanguage, children }: { shop: ShopInfo; locale: Locale; theme: string; current?: PageKey; otherLanguage?: string; children: ReactNode }) {
  return <ChatPlace on={shop.chatEnabled} locale={locale} phone={shop.contactPhone} email={shop.contactEmail}><div className="sato" data-theme={theme}>
    <LocaleDocument locale={locale} />
    <header className="sato-header">
      <div className="sato-width sato-bar">
        <Link className="sato-brand" href={`/${locale}`} prefetch={false} aria-label={`METSÄNILO, ${words[locale].home.toLowerCase()}`}>
          <svg viewBox="0 0 34 28" aria-hidden="true"><path d="M3 14c6-6 11-5 14-1-5 4-10 5-14 1z" /><path d="M10 4c8-3 12 0 12 6-6 1-11-1-12-6z" /><path d="M20 14c5-4 9-3 12 0-4 5-8 5-12 0z" /></svg>METSÄNILO
        </Link>
        <nav className="sato-links" aria-label={words[locale].menu}><Links shop={shop} locale={locale} current={current} /></nav>
        <ChatButton place="menu" />
        <LanguageLink locale={locale} href={otherLanguage} />
        <PhoneMenu locale={locale} label={words[locale].menu}><Links shop={shop} locale={locale} current={current} /></PhoneMenu>
      </div>
    </header>
    {children}
    {/* On a phone; a step with "Continue" or "Send" has the chat in its help box instead (#1200). */}
    <ChatButton place="bar" />
    <ChatHost />
  </div></ChatPlace>;
}

export function Footer({ shop, locale, today }: { shop: ShopInfo; locale: Locale; today: string }) {
  const t = words[locale];
  return <footer className="sato-footer" id="contact">
    <div className="sato-width">
      <div><strong>METSÄNILO</strong><p>{t.slogan} · {t.season} {today.slice(0, 4)}</p></div>
      <div className="sato-footer-contact">
        {shop.contactPhone && <a href={`tel:${shop.contactPhone}`}>{formatPhone(shop.contactPhone)}</a>}
        {shop.contactEmail && <a href={`mailto:${shop.contactEmail}`}>{shop.contactEmail}</a>}
      </div>
      <nav aria-label={t.footer}><Links shop={shop} locale={locale} /><PickerLink shop={shop} locale={locale} /><LegalLinks locale={locale} /></nav>
    </div>
  </footer>;
}

/** A whole page. Without the shop there is no menu to show and nobody to call. */
export function Page({ shop, today, children, ...frame }: Omit<Parameters<typeof Frame>[0], "shop"> & { shop?: ShopInfo; today?: string }) {
  if (!shop || !today) return <div className="sato" data-theme={frame.theme}><LocaleDocument locale={frame.locale} />{children}</div>;
  return <Frame shop={shop} {...frame}>{children}<Footer shop={shop} locale={frame.locale} today={today} /></Frame>;
}
