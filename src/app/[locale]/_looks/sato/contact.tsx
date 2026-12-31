import Link from "next/link";
import { formatPhone, phoneDigits } from "@/domain/phone-number";
import type { Locale } from "@/lib/format";
import { reservationWords } from "../../_shop/reservation-words";
import { ChatButton } from "./chat";

type Contact = { phone: string; email: string };

/** Call first, then the messages. An email when the shop has no phone number, and nothing without either. */
export function ContactButtons({ locale, phone, email, main = false }: Contact & { locale: Locale; /** Under a message of the shop: call is what to do now, and one button for a message is enough. */ main?: boolean }) {
  const t = reservationWords[locale];
  const first = `sato-button${main ? "" : " sato-quiet"}`;
  if (!phone) return email ? <div className="sato-contact-buttons"><a className={first} href={`mailto:${email}`}>{t.email1}</a></div> : null;
  return <div className="sato-contact-buttons">
    <a className={first} href={`tel:${phone}`}>{t.call} <span>{formatPhone(phone)}</span></a>
    <a className="sato-button sato-quiet" href={`sms:${phone}`}>{main ? t.message1 : t.text}</a>
    {!main && <a className="sato-button sato-quiet" href={`https://wa.me/${phoneDigits(phone)}`} target="_blank" rel="noreferrer">WhatsApp</a>}
  </div>;
}

export function ContactCard({ locale, contact, about }: { locale: Locale; contact: Contact; about: "reserving" | "questions" }) {
  const t = reservationWords[locale];
  if (!contact.phone && !contact.email) return null;
  const title = about === "reserving" ? (contact.phone ? t.byPhone : t.byEmail) : contact.phone ? t.questions : t.questionsEmail;
  return <section className="sato-contact"><h2>{title}</h2><ContactButtons locale={locale} {...contact} /></section>;
}

/** On every step of the reservation. `chat`: the step has "Continue" or "Send", so the chat is here and not in a bar over them (#1200). */
export function HelpLine({ locale, contact: { phone, email }, chat = false }: { locale: Locale; contact: Contact; chat?: boolean }) {
  const t = reservationWords[locale];
  if (!phone && !email && !chat) return null;
  return <div className="sato-help">
    {(phone || email) && <p>{phone ? t.help : t.helpEmail} <a href={phone ? `tel:${phone}` : `mailto:${email}`}>{phone ? formatPhone(phone) : email}</a></p>}
    {chat && <ChatButton place="line" />}
  </div>;
}

/** Always at the bottom, whatever staff show in the menu. */
export function LegalLinks({ locale }: { locale: Locale }) {
  const t = reservationWords[locale];
  return <>
    <Link href={locale === "fi" ? "/fi/tietosuoja" : "/en/privacy"} prefetch={false}>{t.privacy}</Link>
    <Link href={locale === "fi" ? "/fi/evasteet" : "/en/cookies"} prefetch={false}>{t.cookies}</Link>
  </>;
}

/** A message of the shop. `bad`: something did not work. */
export function Note({ title, text, bad = false }: { title?: string; text: string; bad?: boolean }) {
  return <div className={`sato-note${bad ? " sato-note-bad" : ""}`}>{title && <strong>{title}</strong>}<p>{text}</p></div>;
}

export function PausedNote({ locale, contact, notSent = false }: { locale: Locale; contact: Contact; notSent?: boolean }) {
  const t = reservationWords[locale];
  return <><Note title={t.pausedTitle} text={`${notSent ? t.notSent : t.pausedText}${contact.phone ? ` ${t.weHelp}` : contact.email ? ` ${t.weHelpByEmail}` : ""}`} bad={notSent} /><ContactButtons locale={locale} {...contact} main /></>;
}

export function SeasonOverNote({ locale, contact }: { locale: Locale; contact: Contact }) {
  const t = reservationWords[locale];
  return <><Note title={t.seasonOver} text={t.seasonOverText} /><ContactButtons locale={locale} {...contact} main /></>;
}

/** The reservation may be with the shop already, so sending another one is not the next step. */
export function ReceivedNote({ locale, contact }: { locale: Locale; contact: Contact }) {
  const t = reservationWords[locale];
  return <><Note bad title={t.received} text={contact.phone || !contact.email ? t.receivedText : t.receivedByEmail} /><ContactButtons locale={locale} {...contact} main /></>;
}
