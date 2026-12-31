import Link from "next/link";
import Image from "next/image";
import type { ComponentProps, ReactNode } from "react";
import { ChevronDown, Mail, MessageSquare, Phone, ShieldCheck } from "lucide-react";
import { paymentText } from "@/domain/payment-method-names";
import { formatPhone, phoneDigits } from "@/domain/phone-number";
import { isLocale, type Locale } from "@/lib/format";
import { LocaleDocument } from "../../_shop/locale-document";
import type { Look } from "../look";
import { MobileNav } from "./mobile-nav";
import { PickerLink } from "./picker-page";

const navCopy = {
  fi: { home: "Etusivu", how: "Miten toimii", reviews: "Arvostelut", about: "Meistä", reserve: "Varaa marjoja", contact: "Yhteys" },
  en: { home: "Home", how: "How it works", reviews: "Reviews", about: "About us", reserve: "Reserve berries", contact: "Contact" },
} satisfies Record<Locale, Record<string, string>>;

const content = {
  fi: {
    "how-it-works": { eyebrow: "Näin se toimii", title: "Miten varaus toimii", intro: "Metsänilo yhdistää Satakunnan metsien puhtaan sadon helppoon paikalliseen toimitukseen.", ctaTitle: "Valmis nauttimaan tuoreesta sadosta?", cta: "Varaa marjoja", steps: [["1", "Valitse marjat ja varaa", "Valitse marja, pakkauskoko ja nouto tai kotiinkuljetus."], ["2", "Saat vahvistusviestin", "Vahvistamme varauksesi WhatsAppilla, tekstiviestillä tai puhelimitse."], ["3", "Poimimme ja puhdistamme", "Oma poimijatiimimme poimii, puhdistaa ja pakkaa marjat saman päivän aikana."], ["4", "Nouda ja maksa", "Nouda sovittuna aikana tai vastaanota toimitus."]] },
    about: { eyebrow: "Meidän tarinamme", title: "METSÄNILO — Satakunnan luonto & sato", quote: "METSÄNILO syntyi halusta tuoda Satakunnan metsien tuoreet marjat suoraan pöytään — saman päivän aikana poimittuina ja toimitettuina.", body: "Oma poimijatiimimme lähtee joka päivä Satakunnan metsiin. Poimimme marjat, puhdistamme ja pakkaamme ne huolellisesti ja toimitamme ne saman päivän aikana, jotta tuoreus säilyy matkalla metsästä asiakkaalle.", values: [["100 % kotimainen", "Poimimme marjat Satakunnan lähimetsistä ja toimitamme ne saman päivän aikana."], ["Valmiiksi perattu", "Marjat puhdistetaan ja tarkistetaan käsin lehtien ja roskien poistamiseksi, valmiina tuoreena tai pakkaseen."], ["Rehti ja luotettava", "Hinnat ovat selkeät ja maksat vasta noudon tai toimituksen yhteydessä."]] },
  },
  en: {
    "how-it-works": { eyebrow: "Simple steps", title: "How ordering works", intro: "METSÄNILO connects fresh forest berries with smooth local delivery in Satakunta.", ctaTitle: "Ready to enjoy fresh wild berries?", cta: "Reserve berries", steps: [["1", "Select berries & reserve", "Choose your berries, package size and pickup or local delivery."], ["2", "Get a confirmation message", "We confirm your reservation by WhatsApp, SMS or phone."], ["3", "Picked and cleaned the same day", "Our own picking team picks, cleans and packs the berries on the same day."], ["4", "Pickup and payment", "Collect your berries or receive delivery."]] },
    about: { eyebrow: "Our story", title: "METSÄNILO — Satakunnan nature & harvest", quote: "METSÄNILO was born from a desire to bring fresh berries from Satakunta's forests straight to the table — picked and delivered on the very same day.", body: "Our own picking team heads into the forests of Satakunta every day. We pick, carefully clean and pack the berries, then deliver them on the same day so they stay fresh from the forest to your home.", values: [["100% Finnish harvest", "We pick from local forests in Satakunta and deliver on the same day."], ["Ready and cleaned", "Berries are cleaned and hand inspected, ready to enjoy fresh or freeze."], ["Fair and reliable", "Prices are clear and payment is made when you receive your berries."]] },
  },
} as const;

/**
 * Also the frame of "Become a picker" (#1186) and of an order's page (#1218): the shared page comes as `children`, between the menu and the footer.
 * `otherLanguage` replaces the language link when the address holds a private link: the picker's own page (#1190) and an order's page.
 */
type InfoProps = ComponentProps<Look["InfoPage"]> | (Omit<ComponentProps<Look["InfoPage"]>, "kind"> & { kind: "become-a-picker" | "order"; otherLanguage?: string; children: ReactNode });

export const InfoPage = ({ locale, kind, shop, theme, paymentMethods, ...rest }: InfoProps) => {
  const { contactEmail, contactPhone, reviewsVisible = true, howItWorksVisible = true, aboutUsVisible = true, logoUrl } = shop ?? {};
  const framed = "children" in rest;
  const t = content[locale][kind === "how-it-works" ? kind : "about"];
  const nav = navCopy[locale];
  const other = locale === "fi" ? "en" : "fi";
  const whatsappNumber = contactPhone && phoneDigits(contactPhone);
  const navLink = (href: string, label: string, active: boolean) => <Link className={active ? "nav-link-active" : ""} href={href}>{label}</Link>;

  return (
    <main className="storefront info-page" data-theme={theme} data-private-page={"otherLanguage" in rest || undefined}>
      <LocaleDocument locale={locale} />
      <header className="storefront-header">
        <div className="shell storefront-nav">
          <Link className="brand-lockup" href={`/${locale}`}>
            {logoUrl ? (
              <Image src={logoUrl} alt="Metsänilo" width={140} height={28} unoptimized className="h-7 w-auto object-contain" />
            ) : (
              <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
            )}
            <span><strong>METSÄNILO</strong></span>
          </Link>
          <nav className="storefront-nav-links" aria-label={locale === "fi" ? "Päävalikko" : "Main navigation"}>
            {navLink(`/${locale}`, nav.home, false)}
            {navLink(`/${locale}/reserve`, nav.reserve, false)}
            {howItWorksVisible && navLink(`/${locale}/how-it-works`, nav.how, kind === "how-it-works")}
            {reviewsVisible && navLink(`/${locale}/reviews`, nav.reviews, false)}
            {aboutUsVisible && navLink(`/${locale}/about`, nav.about, kind === "about")}
          </nav>
          <MobileNav
            locale={locale}
            active={kind === "how-it-works" ? "how" : kind === "about" ? "about" : undefined}
            reviewsVisible={reviewsVisible}
            howItWorksVisible={howItWorksVisible}
            aboutUsVisible={aboutUsVisible}
          />
          <Link className="locale-switch" href={(framed && rest.otherLanguage) || `/${other}/${kind}`} hrefLang={other}>
            {locale === "fi" ? "English" : "Suomeksi"}<span aria-hidden="true">↗</span>
          </Link>
        </div>
      </header>
      {framed && <section className="shell">{rest.children}</section>}
      {kind === "how-it-works" && (
        <>
          <section className="shell info-hero" aria-labelledby="info-title">
            <p className="eyebrow">{t.eyebrow}</p>
            <h1 id="info-title">{t.title}</h1>
            <p>{content[locale]["how-it-works"].intro}</p>
          </section>
          <section className="shell info-trust-banner" aria-label={locale === "fi" ? "Maksutiedot" : "Payment information"}>
            <span className="trust-badge-icon" aria-hidden="true"><ShieldCheck className="w-6 h-6 text-[var(--forest)]" /></span>
            <div className="trust-banner-copy">
              <strong>{locale === "fi" ? "Miten voin maksaa?" : "How can I pay?"}</strong>
              <span>{paymentText(paymentMethods, locale)}</span>
            </div>
          </section>
          <section className="shell info-grid" aria-label={t.title}>
            {content[locale]["how-it-works"].steps.map(([number, title, text]) => (
              <article className="info-step-card" key={number}>
                <span className="info-number">{number}</span>
                <h2>{title}</h2>
                <p>{text}</p>
              </article>
            ))}
          </section>
          <section className="shell info-faq" aria-labelledby="faq-title">
            <h2 id="faq-title">{locale === "fi" ? "Usein kysyttyä" : "Common questions"}</h2>
            <details>
              <summary>
                <span>{locale === "fi" ? "Mitä jos sää muuttaa poimintaa?" : "What if weather changes the harvest?"}</span>
                <span className="faq-icon" aria-hidden="true"><ChevronDown /></span>
              </summary>
              <p>{locale === "fi" ? "Ilmoitamme mahdollisesta päivämäärän muutoksesta viestillä." : "We will message you if the fulfillment date needs to change."}</p>
            </details>
          </section>
          <InfoCta locale={locale} title={content[locale]["how-it-works"].ctaTitle} label={content[locale]["how-it-works"].cta} />
        </>
      )}
      {kind === "about" && (
        <>
          <section className="shell info-hero" aria-labelledby="info-title">
            <p className="eyebrow">{t.eyebrow}</p>
            <h1 id="info-title">{t.title}</h1>
          </section>
          <section className="shell story-card">
            <p className="story-quote">“{content[locale].about.quote}”</p>
            <p className="story-body">{content[locale].about.body}</p>
            <div className="value-grid">
              {content[locale].about.values.map(([title, text], index) => (
                <article className={index === 0 ? "value-card value-card-green" : "value-card value-card-gold"} key={title}>
                  <h2>{title}</h2>
                  <p>{text}</p>
                </article>
              ))}
            </div>
          </section>
          <section className="shell info-contact-card">
            <p className="eyebrow">{locale === "fi" ? "Tarvitsetko apua?" : "Need a hand?"}</p>
            <h2>{locale === "fi" ? "Varaa mieluummin viestillä" : "Prefer to message us?"}</h2>
            <p>{locale === "fi" ? "Voit ottaa meihin yhteyttä WhatsAppilla, tekstiviestillä tai puhelimitse." : "Contact us by WhatsApp, SMS or phone if filling in the form feels difficult."}</p>
            <div className="info-contact-actions">
              {whatsappNumber && (
                <a className="btn btn-secondary" href={`https://wa.me/${whatsappNumber}`} target="_blank" rel="noreferrer">
                  <MessageSquare className="w-4 h-4 mr-1.5" aria-hidden="true" />
                  <span>WhatsApp</span>
                </a>
              )}
              {contactPhone && (
                <>
                  <a className="btn btn-secondary" href={`sms:${contactPhone}`}>
                    <MessageSquare className="w-4 h-4 mr-1.5" aria-hidden="true" />
                    <span>{locale === "fi" ? "Lähetä tekstiviesti" : "Send SMS"}</span>
                  </a>
                  <a className="btn btn-secondary" href={`tel:${contactPhone}`}>
                    <Phone className="w-4 h-4 mr-1.5" aria-hidden="true" />
                    <span>{locale === "fi" ? "Soita meille" : "Call us"}</span>
                  </a>
                </>
              )}
              {contactEmail && (
                <a className="text-link" href={`mailto:${contactEmail}`}>
                  <Mail className="w-4 h-4 mr-1.5" aria-hidden="true" />
                  <span>{contactEmail}</span>
                </a>
              )}
            </div>
          </section>
        </>
      )}
      <footer className="storefront-footer">
        <div className="shell">
          <div className="footer-tier-top">
            <div className="footer-brand-summary">
              <strong>METSÄNILO</strong>
              <p>{locale === "fi" ? `Satakunnan metsästä pöytään · Kausi ${new Date().getFullYear()}` : `From Satakunta forest to table · Season ${new Date().getFullYear()}`}</p>
            </div>
            <div className="footer-contact-links">
              {contactPhone && (
                <a className="footer-contact-item" href={`tel:${contactPhone}`}>
                  <Phone aria-hidden="true" /> {formatPhone(contactPhone)}
                </a>
              )}
              {contactEmail && (
                <a className="footer-contact-item" href={`mailto:${contactEmail}`}>
                  <Mail aria-hidden="true" /> {contactEmail}
                </a>
              )}
            </div>
          </div>

          <div className="footer-tier-bottom">
            <nav className="footer-inline-nav" aria-label={locale === "fi" ? "Alatunnisteen valikko" : "Footer links"}>
              <Link href={`/${locale}`}>{nav.home}</Link>
              <Link href={`/${locale}/reserve`}>{nav.reserve}</Link>
              {howItWorksVisible && <Link href={`/${locale}/how-it-works`}>{nav.how}</Link>}
              {reviewsVisible && <Link href={`/${locale}/reviews`}>{nav.reviews}</Link>}
              {aboutUsVisible && <Link href={`/${locale}/about`}>{nav.about}</Link>}
              <PickerLink shop={shop} locale={locale} />
              <Link href={locale === "fi" ? "/fi/tietosuoja" : "/en/privacy"}>{locale === "fi" ? "Tietosuojaseloste" : "Privacy notice"}</Link>
              <Link href={locale === "fi" ? "/fi/evasteet" : "/en/cookies"}>{locale === "fi" ? "Evästeet" : "Cookies"}</Link>
            </nav>
            <span className="footer-copy-note">© {new Date().getFullYear()} METSÄNILO</span>
          </div>
        </div>
      </footer>
      {/* Not over a form: the reserve page leaves it out too. */}
      {!framed && (
        <Link className="mobile-reserve-cta" href={`/${locale}/reserve`}>
          {nav.reserve}<span aria-hidden="true">→</span>
        </Link>
      )}
    </main>
  );
};

function InfoCta({ locale, title, label }: { locale: Locale; title: string; label: string }) { return <section className="shell info-cta"><h2>{title}</h2><p>{locale === "fi" ? "Varaa marjat ennen kuin päivän satokapasiteetti täyttyy." : "Reserve your berries before daily harvest capacity is full."}</p><Link className="btn btn-accent" href={`/${locale}/reserve`}>{label}<span aria-hidden="true">→</span></Link></section>; }

export function isInfoLocale(value: string): value is Locale { return isLocale(value); }
