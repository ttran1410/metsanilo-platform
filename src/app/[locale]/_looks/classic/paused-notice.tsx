import { formatPhone } from "@/domain/phone-number";
import type { Locale } from "@/lib/format";

const text = {
  fi: { title: "Verkkovaraukset ovat tauolla", body: "Emme ota juuri nyt uusia varauksia verkossa. Jo tehdyt varaukset eivät muutu.", notSent: "Varaustasi ei lähetetty.", kept: "Kirjoittamasi tiedot ovat yhä tällä sivulla.", phone: "Soita tai laita viesti, niin autamme.", email: "Lähetä sähköpostia, niin autamme.", call: "Soita", message: "Lähetä viesti", write: "Lähetä sähköpostia" },
  en: { title: "Online reservations are paused", body: "We are not taking new reservations online right now. Reservations already made do not change.", notSent: "Your reservation was not sent.", kept: "What you typed is still on this page.", phone: "Call or send a message and we will help.", email: "Send us an email and we will help.", call: "Call", message: "Send a message", write: "Send an email" },
} satisfies Record<Locale, Record<string, string>>;

type Contact = { locale: Locale; phone: string; email: string };

const helpText = ({ locale, phone, email }: Contact) => phone ? text[locale].phone : email ? text[locale].email : "";

/** The first way to reach the shop: call, or write an email when it has no phone number. Nothing without either. */
export function PausedContactLink({ locale, phone, email, className = "btn" }: Contact & { className?: string }) {
  const t = text[locale];
  if (phone) return <a className={className} href={`tel:${phone}`}>{t.call} {formatPhone(phone)}</a>;
  return email ? <a className={className} href={`mailto:${email}`}>{t.write}</a> : null;
}

function PausedActions(contact: Contact) {
  if (!contact.phone && !contact.email) return null;
  return (
    <div className="paused-notice-actions">
      <PausedContactLink {...contact} />
      {contact.phone && <a className="btn btn-secondary" href={`sms:${contact.phone}`}>{text[contact.locale].message}</a>}
    </div>
  );
}

/** What a customer reads while staff have paused the web shop (#917). `heading` is `h1` where the page has no other title. */
export function PausedNotice({ heading: Heading = "h2", ...contact }: Contact & { heading?: "h1" | "h2" }) {
  const t = text[contact.locale];
  return (
    <section className="paused-notice" aria-labelledby="paused-title">
      <div className="shell">
        <div className="paused-notice-copy">
          <Heading id="paused-title">{t.title}</Heading>
          <p>{t.body} {helpText(contact)}</p>
        </div>
        <PausedActions {...contact} />
      </div>
    </section>
  );
}

/** Inside the form's message, when the web shop was paused after the form was opened. */
export function PausedRefusal(contact: Contact) {
  const t = text[contact.locale];
  return (
    <>
      <strong>{t.title}</strong>
      <span>{[t.notSent, helpText(contact), t.kept].filter(Boolean).join(" ")}</span>
      <PausedActions {...contact} />
    </>
  );
}
