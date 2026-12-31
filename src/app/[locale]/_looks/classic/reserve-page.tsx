import { ArrowUpRight, Mail, Phone } from "lucide-react";
import { formatPhone } from "@/domain/phone-number";
import { copy } from "@/lib/i18n";
import { LocaleDocument } from "../../_shop/locale-document";
import type { Look } from "../look";
import { HighlightReviews } from "./highlight-reviews";
import { MobileNav } from "./mobile-nav";
import { OrderForm } from "./order-form";
import { PausedNotice } from "./paused-notice";
import { PickerLink } from "./picker-page";

export const ReservePage: Look["ReservePage"] = ({ locale, theme, shop, today, reservation, noticeText, highlights }) => {
  const t = copy[locale];
  return (
    <main className="storefront" data-theme={theme}>
      <LocaleDocument locale={locale} />
      <header className="storefront-header">
        <div className="shell storefront-nav">
          <a className="brand-lockup" href={`/${locale}`}>
            <span className="brand-mark" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span>
              <strong>METSÄNILO</strong>
            </span>
          </a>
          <nav
            className="storefront-nav-links"
            aria-label={locale === "fi" ? "Päävalikko" : "Main navigation"}
          >
            <a href={`/${locale}`}>{locale === "fi" ? "Etusivu" : "Home"}</a>
            <a className="nav-link-active" href={`/${locale}/reserve`}>
              {locale === "fi" ? "Varaa marjoja" : "Reserve berries"}
            </a>
            {shop.howItWorksVisible && (
              <a href={`/${locale}/how-it-works`}>
                {locale === "fi" ? "Miten toimii" : "How it works"}
              </a>
            )}
            {shop.reviewsVisible && (
              <a href={`/${locale}/reviews`}>
                {locale === "fi" ? "Arvostelut" : "Reviews"}
              </a>
            )}
            {shop.aboutUsVisible && (
              <a href={`/${locale}/about`}>
                {locale === "fi" ? "Meistä" : "About us"}
              </a>
            )}
          </nav>
          <MobileNav
            locale={locale}
            active="reserve"
            reviewsVisible={shop.reviewsVisible}
            howItWorksVisible={shop.howItWorksVisible}
            aboutUsVisible={shop.aboutUsVisible}
          />
          <a
            className="locale-switch"
            href={`/${locale === "fi" ? "en" : "fi"}/reserve`}
          >
            {t.switchLocale}
            <ArrowUpRight aria-hidden="true" />
          </a>
        </div>
      </header>
      {!reservation ? <PausedNotice heading="h1" locale={locale} phone={shop.contactPhone} email={shop.contactEmail} /> : <section
        className="order-section reserve-page-section"
        aria-labelledby="reserve-title"
      >
        <div className="shell">
          <div className="order-intro">
            <div>
              <p className="eyebrow">
                {locale === "fi" ? "Varaa verkossa" : "Reserve online"}
              </p>
              <h1 id="reserve-title">{t.shopHeading}</h1>
              <p className="order-intro-lede">
                {locale === "fi"
                  ? "Valitse marjat, nouto- tai toimituspäivä ja yhteystietosi."
                  : "Choose your products, fulfillment date and contact details."}
              </p>
            </div>
            <div className="order-intro-note">
              <p>{t.pending}</p>
            </div>
          </div>
          {noticeText && (
            <div className="reserve-selection-notice" role="status">
              {noticeText}
            </div>
          )}
          <OrderForm {...reservation} />
        </div>
      </section>}
      {highlights && <HighlightReviews locale={locale} {...highlights} />}
      <footer className="storefront-footer">
        <div className="shell">
          <div className="footer-tier-top">
            <div className="footer-brand-summary">
              <strong>METSÄNILO</strong>
              <p>
                {locale === "fi"
                  ? `Satakunnan metsästä pöytään · Kausi ${today.slice(0, 4)}`
                  : `From Satakunta forest to table · Season ${today.slice(0, 4)}`}
              </p>
            </div>
            <div className="footer-contact-links">
              {shop.contactPhone && (
                <a
                  className="footer-contact-item"
                  href={`tel:${shop.contactPhone}`}
                >
                  <Phone aria-hidden="true" /> {formatPhone(shop.contactPhone)}
                </a>
              )}
              {shop.contactEmail && (
                <a
                  className="footer-contact-item"
                  href={`mailto:${shop.contactEmail}`}
                >
                  <Mail aria-hidden="true" /> {shop.contactEmail}
                </a>
              )}
            </div>
          </div>
          <div className="footer-tier-bottom">
            <nav
              className="footer-inline-nav"
              aria-label={
                locale === "fi" ? "Alatunnisteen valikko" : "Footer links"
              }
            >
              <a href={`/${locale}`}>{locale === "fi" ? "Etusivu" : "Home"}</a>
              <a href={`/${locale}/reserve`}>
                {locale === "fi" ? "Varaa marjoja" : "Reserve berries"}
              </a>
              {shop.howItWorksVisible && (
                <a href={`/${locale}/how-it-works`}>
                  {locale === "fi" ? "Miten toimii" : "How it works"}
                </a>
              )}
              {shop.reviewsVisible && (
                <a href={`/${locale}/reviews`}>
                  {locale === "fi" ? "Arvostelut" : "Reviews"}
                </a>
              )}
              {shop.aboutUsVisible && (
                <a href={`/${locale}/about`}>
                  {locale === "fi" ? "Meistä" : "About us"}
                </a>
              )}
              <PickerLink shop={shop} locale={locale} />
              <a href={locale === "fi" ? "/fi/tietosuoja" : "/en/privacy"}>
                {locale === "fi" ? "Tietosuojaseloste" : "Privacy notice"}
              </a>
              <a href={locale === "fi" ? "/fi/evasteet" : "/en/cookies"}>
                {locale === "fi" ? "Evästeet" : "Cookies"}
              </a>
            </nav>
            <span className="footer-copy-note">
              © {today.slice(0, 4)} METSÄNILO
            </span>
          </div>
        </div>
      </footer>
    </main>
  );
};
