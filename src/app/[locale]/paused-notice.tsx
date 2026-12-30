import { formatPhone } from "@/domain/phone-number";
import type { Locale } from "@/lib/format";

const text = {
  fi: { title: "Verkkovaraukset ovat tauolla", body: "Emme ota juuri nyt uusia varauksia verkossa. Jo tehdyt varaukset eivät muutu.", phone: "Soita tai laita viesti, niin autamme.", email: "Lähetä sähköpostia, niin autamme.", call: "Soita", message: "Lähetä viesti", write: "Lähetä sähköpostia" },
  en: { title: "Online reservations are paused", body: "We are not taking new reservations online right now. Reservations already made do not change.", phone: "Call or send a message and we will help.", email: "Send us an email and we will help.", call: "Call", message: "Send a message", write: "Send an email" },
} satisfies Record<Locale, Record<string, string>>;

/** What a customer reads while staff have paused the web shop (#917). `heading` is `h1` where the page has no other title. */
export function PausedNotice({ locale, phone, email, heading: Heading = "h2" }: { locale: Locale; phone: string; email: string; heading?: "h1" | "h2" }) {
  const t = text[locale];
  return (
    <section className="paused-notice" aria-labelledby="paused-title">
      <div className="shell">
        <div className="paused-notice-copy">
          <Heading id="paused-title">{t.title}</Heading>
          <p>{t.body} {phone ? t.phone : email && t.email}</p>
        </div>
        {phone ? (
          <div className="paused-notice-actions">
            <a className="btn" href={`tel:${phone}`}>{t.call} {formatPhone(phone)}</a>
            <a className="btn btn-secondary" href={`sms:${phone}`}>{t.message}</a>
          </div>
        ) : email && (
          <div className="paused-notice-actions"><a className="btn" href={`mailto:${email}`}>{t.write}</a></div>
        )}
      </div>
    </section>
  );
}
