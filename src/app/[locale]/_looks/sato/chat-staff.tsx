"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { PhoneField } from "@/app/phone-field";
import { phoneProblemText } from "@/app/phone-text";
import { VISITOR_MESSAGE_MAX_LENGTH } from "@/domain/inbox/inbox-values";
import { formatPhone, readPhone, type PhoneCountry } from "@/domain/phone-number";
import type { ChatSetup } from "../../_shop/chat-place";
import { chatWords } from "../../_shop/chat-words";
import { endConversation, refuseFirst, sayPreview, sendFirst, sendNext, showView, tookViewFocus, typeDraft, typeFirst, useConversation, type ConversationProblem } from "../../_shop/use-conversation";
import { ContactButtons } from "./contact";
import { Field } from "./details-step";

type Asked = Array<{ question: string; topic: string | null }>;

function Problem({ kind, setup: { locale, phone, email } }: { kind: ConversationProblem; setup: ChatSetup }) {
  const t = chatWords[locale];
  const shown = phone && formatPhone(phone);
  const line = kind === "closed" ? t.cannotWrite(shown) : kind === "busy" ? t.busy(shown) : kind === "ended" ? t.ended : kind === "preview" ? t.preview : kind === "offline" ? t.offline : t.other;
  return <div className={`sato-note${kind === "preview" || kind === "ended" ? "" : " sato-note-bad"}`}>
    <p>{line}</p>
    {(kind === "closed" || kind === "busy") && <ContactButtons locale={locale} phone={phone ?? ""} email={email ?? ""} main />}
  </div>;
}

/** The first message to staff (#1205): all three are needed, so somebody can answer also after the page is closed. */
export function StaffForm({ setup, country, promise, asked }: { setup: ChatSetup; country: PhoneCountry; /** When staff usually answer, from Settings. */ promise: string; /** What the customer asked the bot, newest last. */ asked: Asked }) {
  const { locale, preview } = setup;
  const t = chatWords[locale];
  const { typed, fieldErrors, sending, problem, focus } = useConversation();
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { if (focus) { heading.current?.focus(); tookViewFocus(); } }, [focus]);
  // The first wrong field, also when the shop found it.
  const wrong = ["message", "phone", "name"].find((field) => fieldErrors[field]);
  const tried = useRef(false);
  useEffect(() => {
    if (!wrong || sending || !tried.current) return;
    tried.current = false;
    form.current?.querySelector<HTMLElement>(`[data-field="sato-chat-${wrong}"] :is(textarea, input[aria-invalid])`)?.focus();
  }, [wrong, sending, fieldErrors]);

  function send(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    tried.current = true;
    const reading = readPhone(typed.phone, country);
    const errors = {
      ...!typed.message.trim() && { message: t.enterMessage },
      ...!typed.phone.trim() ? { phone: t.enterPhone } : reading.problem && { phone: reading.problem },
      ...typed.name.trim().length < 2 && { name: t.enterName },
    };
    if (Object.keys(errors).length) return refuseFirst(errors);
    if (preview) return sayPreview();
    void sendFirst(asked, locale);
  }
  // The shop sends a code; the page has said its own sentence already.
  const error = (field: "message" | "phone" | "name") => {
    const code = fieldErrors[field];
    if (!code) return undefined;
    if (field === "phone") return phoneProblemText[locale][code as keyof (typeof phoneProblemText)["fi"]] ?? t.enterPhone;
    return field === "name" ? t.enterName : t.enterMessage;
  };
  const described = (field: "message" | "phone" | "name", help = false) => ({
    id: `sato-chat-${field}`, name: field, "aria-invalid": fieldErrors[field] ? true : undefined,
    "aria-describedby": [fieldErrors[field] && `sato-chat-${field}-error`, help && `sato-chat-${field}-help`].filter(Boolean).join(" ") || undefined,
  });

  return <form ref={form} className="sato-chat-staff" onSubmit={send} noValidate>
    <h3 ref={heading} tabIndex={-1}>{t.write}</h3>
    <p>{promise}</p>
    <div role="alert" className="sato-chat-said">{problem && <Problem kind={problem} setup={setup} />}</div>
    <Field name="sato-chat-message" label={t.yourMessage} error={error("message")}>
      <textarea {...described("message")} rows={4} maxLength={VISITOR_MESSAGE_MAX_LENGTH} value={typed.message} readOnly={sending} onChange={(event) => typeFirst({ message: event.target.value })} required />
    </Field>
    <Field name="sato-chat-phone" label={t.phone} help={t.phoneHelp} error={error("phone")}>
      <PhoneField {...described("phone", true)} className="sato-phone-box" home={country} locale={locale} value={typed.phone} readOnly={sending} onChange={(phone) => typeFirst({ phone })} autoComplete="tel" maxLength={30} required />
    </Field>
    <Field name="sato-chat-name" label={t.name} error={error("name")}>
      <input {...described("name")} value={typed.name} readOnly={sending} onChange={(event) => typeFirst({ name: event.target.value })} autoComplete="name" maxLength={120} required />
    </Field>
    <p className="sato-fine">{t.weSave}{asked.length > 0 && ` ${t.alsoAsked}`} <Link href={locale === "fi" ? "/fi/tietosuoja" : "/en/privacy"} className="sato-text-link" prefetch={false} target="_blank">{t.privacy}</Link></p>
    <div className="sato-chat-steps">
      <button type="submit" className="sato-button" aria-disabled={sending || undefined}>{sending ? t.sending : t.send}</button>
      <button type="button" className="sato-button sato-quiet" onClick={() => showView("assistant")}>{t.back}</button>
    </div>
  </form>;
}

/** An answer's words. The shop's own addresses, as the page of an order, are links (#1376); any other stays text. */
function Words({ text }: { text: string }) {
  return text.split(/(https?:\/\/\S*[^\s.,;:!?)])/).map((part, index) => part.startsWith(`${window.location.origin}/`)
    ? <a key={index} className="sato-text-link" href={part}>{part}</a> : part);
}

/** What the customer and staff wrote. An answer never says who of the staff wrote it. */
export function StaffMessages({ setup, promise }: { setup: ChatSetup; promise: string }) {
  const t = chatWords[setup.locale];
  const { conversation: { messages, canWrite, late }, sentTo, draft, sending, problem, focus } = useConversation();
  const [ending, setEnding] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const endButton = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const newest = messages.at(-1)?.id;
  // A line or a question under the messages makes their box smaller: the newest stays in view.
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [newest, problem, canWrite, ending, late]);
  useEffect(() => { if (focus) { log.current?.focus({ preventScroll: true }); tookViewFocus(); } }, [focus]);

  const send = (event: FormEvent) => { event.preventDefault(); void sendNext(setup.locale); field.current?.focus(); };
  return <>
    <div ref={log} className="sato-chat-log" role="log" aria-live="polite" aria-relevant="additions" aria-label={t.tabMessages} tabIndex={0}>
      {messages.map(({ id, from, text }) => from === "CUSTOMER"
        ? <p key={id} className="sato-chat-me sato-chat-words"><span className="sr-only">{t.you}: </span>{text}</p>
        : <div key={id} className="sato-chat-answer"><p className="sato-chat-who">{t.staff}</p><p className="sato-chat-words"><Words text={text} /></p></div>)}
      {/* Until the first answer, for the customer who wrote it now. After too long a wait, for everybody who still waits (#1438). */}
      {late ? <div className="sato-note"><strong>{t.late}</strong><p>{t.lateNext}</p></div> : sentTo && !messages.some(({ from }) => from === "STAFF") && <div className="sato-note"><strong>{t.sent}</strong><p>{promise} {t.sentNext(formatPhone(sentTo))}</p></div>}
    </div>
    <div role="alert" className="sato-chat-problem">{(problem || !canWrite) && <Problem kind={canWrite ? problem! : "closed"} setup={setup} />}</div>
    {(canWrite || draft) && <form className="sato-chat-form" onSubmit={send}>
      <label htmlFor="sato-chat-next" className="sr-only">{t.enterMessage}</label>
      <textarea ref={field} id="sato-chat-next" name="message" rows={2} maxLength={VISITOR_MESSAGE_MAX_LENGTH} placeholder={t.enterMessage} value={draft} readOnly={!canWrite} onChange={(event) => typeDraft(event.target.value)} />
      {canWrite && <button type="submit" className="sato-button" aria-disabled={sending || undefined}>{sending ? t.sending : t.send}</button>}
    </form>}
    <div className="sato-chat-end">
      {ending ? <div role="group" aria-labelledby="sato-chat-end-ask" aria-describedby="sato-chat-end-text">
        <p id="sato-chat-end-ask"><strong>{t.endAsk}</strong></p><p id="sato-chat-end-text">{t.endText}</p>
        <div className="sato-chat-steps">
          <button type="button" className="sato-button" aria-disabled={sending || undefined} onClick={() => void endConversation()}>{t.endYes}</button>
          <button ref={keep} type="button" className="sato-button sato-quiet" onClick={() => { setEnding(false); requestAnimationFrame(() => endButton.current?.focus()); }}>{t.endNo}</button>
        </div>
      </div> : <button ref={endButton} type="button" className="sato-chat-link" onClick={() => { setEnding(true); requestAnimationFrame(() => keep.current?.focus()); }}>{t.end}</button>}
    </div>
  </>;
}
