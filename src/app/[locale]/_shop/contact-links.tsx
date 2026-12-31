import { formatPhone, phoneDigits } from "@/domain/phone-number";
import type { Locale } from "@/lib/format";
import { reservationWords } from "./reservation-words";

/** Call first, then the messages. An email when the shop has no phone number, and nothing without either. The class names come from the look. */
export function ContactLinks({ locale, phone, email, main = false, list, first, other }: { locale: Locale; phone: string; email: string; /** Under a message of the shop: call is what to do now, and one button for a message is enough. */ main?: boolean; list: string; first: string; other: string }) {
  const t = reservationWords[locale];
  if (!phone) return email ? <div className={list}><a className={first} href={`mailto:${email}`}>{t.email1}</a></div> : null;
  return <div className={list}>
    <a className={first} href={`tel:${phone}`}>{t.call} <span>{formatPhone(phone)}</span></a>
    <a className={other} href={`sms:${phone}`}>{main ? t.message1 : t.text}</a>
    {!main && <a className={other} href={`https://wa.me/${phoneDigits(phone)}`} target="_blank" rel="noreferrer">WhatsApp</a>}
  </div>;
}
