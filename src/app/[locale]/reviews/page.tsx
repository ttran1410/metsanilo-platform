import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowRight, Mail, Phone } from "lucide-react";
import { db } from "@/db/client";
import { getStorefrontShop } from "@/domain/availability";
import { formatPhone } from "@/domain/phone-number";
import { getReviewRollup, listPublishedReviews } from "@/domain/reviews";
import { isLocale, type Locale } from "@/lib/format";
import { LocaleDocument } from "../locale-document";
import { MobileNav } from "../mobile-nav";
import { ReviewsHub } from "./reviews-hub";
import { resolveStorefrontTheme } from "@/domain/storefront-themes";

export const dynamic = "force-dynamic";

const navCopy = {
  fi: { home: "Etusivu", how: "Miten toimii", reviews: "Arvostelut", about: "Meistä", reserve: "Varaa marjoja", contact: "Yhteys" },
  en: { home: "Home", how: "How it works", reviews: "Reviews", about: "About us", reserve: "Reserve berries", contact: "Contact" },
};

export default async function ReviewsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  if (!isLocale(rawLocale)) notFound();
  const locale = rawLocale as Locale;

  const shop = await getStorefrontShop(db());
  if (!shop?.reviewsVisible) notFound();

  const published = await listPublishedReviews(db(), { locale });
  const publishedRows = Array.isArray(published) ? published : published.items;
  const rollup = await getReviewRollup(db());
  const nav = navCopy[locale];
  const other = locale === "fi" ? "en" : "fi";
  const { howItWorksVisible, aboutUsVisible } = shop;

  return (
    <main className="storefront min-h-screen" data-theme={resolveStorefrontTheme(shop.storefrontTheme)}>
      <LocaleDocument locale={locale} />
      
      {/* Navigation Header */}
      <header className="storefront-header">
        <div className="shell storefront-nav">
          <Link className="brand-lockup" href={`/${locale}`}>
            <span className="brand-mark" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span>
              <strong>METSÄNILO</strong>
            </span>
          </Link>
          <nav className="storefront-nav-links" aria-label={locale === "fi" ? "Päävalikko" : "Main navigation"}>
            <Link href={`/${locale}`}>{nav.home}</Link>
            <Link href={`/${locale}/reserve`}>{nav.reserve}</Link>
            {howItWorksVisible && <Link href={`/${locale}/how-it-works`}>{nav.how}</Link>}
            <Link href={`/${locale}/reviews`} className="nav-link-active">
              {nav.reviews}
            </Link>
            {aboutUsVisible && <Link href={`/${locale}/about`}>{nav.about}</Link>}
          </nav>
          <MobileNav
            locale={locale}
            active="reviews"
            howItWorksVisible={howItWorksVisible}
            aboutUsVisible={aboutUsVisible}
          />
          <Link className="locale-switch" href={`/${other}/reviews`} hrefLang={other}>
            {locale === "fi" ? "English" : "Suomeksi"}
            <span aria-hidden="true">↗</span>
          </Link>
        </div>
      </header>

      {/* Main Social Proof Hub */}
      <div className="shell py-8">
          <ReviewsHub locale={locale} initialReviews={publishedRows} rollup={rollup} timezone={shop.timezone} />
      </div>

      {/* Footer */}
      <footer className="storefront-footer mt-16">
        <div className="shell">
          <div className="footer-tier-top">
            <div className="footer-brand-summary">
              <strong>METSÄNILO</strong>
              <p>{locale === "fi" ? `Satakunnan metsästä pöytään · Kausi ${new Date().getFullYear()}` : `From Satakunta forest to table · Season ${new Date().getFullYear()}`}</p>
            </div>
            <div className="footer-contact-links">
              {shop.contactPhone && (
                <a className="footer-contact-item" href={`tel:${shop.contactPhone}`}>
                  <Phone aria-hidden="true" /> {formatPhone(shop.contactPhone)}
                </a>
              )}
              {shop.contactEmail && (
                <a className="footer-contact-item" href={`mailto:${shop.contactEmail}`}>
                  <Mail aria-hidden="true" /> {shop.contactEmail}
                </a>
              )}
            </div>
          </div>

          <div className="footer-tier-bottom">
            <nav className="footer-inline-nav" aria-label={locale === "fi" ? "Alatunnisteen valikko" : "Footer links"}>
              <Link href={`/${locale}`}>{nav.home}</Link>
              <Link href={`/${locale}/reserve`}>{nav.reserve}</Link>
              {howItWorksVisible && <Link href={`/${locale}/how-it-works`}>{nav.how}</Link>}
              <Link href={`/${locale}/reviews`}>{nav.reviews}</Link>
              {aboutUsVisible && <Link href={`/${locale}/about`}>{nav.about}</Link>}
              <Link href={locale === "fi" ? "/fi/tietosuoja" : "/en/privacy"}>{locale === "fi" ? "Tietosuojaseloste" : "Privacy notice"}</Link>
              <Link href={locale === "fi" ? "/fi/evasteet" : "/en/cookies"}>{locale === "fi" ? "Evästeet" : "Cookies"}</Link>
            </nav>
            <span className="footer-copy-note">© {new Date().getFullYear()} METSÄNILO</span>
          </div>
        </div>
      </footer>
      <Link className="mobile-reserve-cta" href={`/${locale}/reserve`}>
        {nav.reserve}<ArrowRight aria-hidden="true" />
      </Link>
    </main>
  );
}
