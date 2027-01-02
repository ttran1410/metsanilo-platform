"use client";

import { useEffect, useRef, type FormEvent, type ReactNode, type RefObject } from "react";
import Image from "next/image";
import Link from "next/link";
import type { ChatAnswer, ChatBlock, ChatButton as Button } from "@/domain/chat";
import { ORDER_TRAIL_TOPIC } from "@/domain/inbox/inbox-values";
import { formatPhone } from "@/domain/phone-number";
import { formatLitres, formatStorefrontDate, type Locale } from "@/lib/format";
import { chatWords, type ChatWords } from "../../_shop/chat-words";
import { closeChat, leaveChatForPage, restoreChatFocus, tookFocus, type ChatSetup } from "../../_shop/chat-place";
import { byTime } from "../../_shop/order-words";
import { pickerPagePath } from "../../_shop/picker-words";
import { price, pricePerLitre, reservationWords, shortDay } from "../../_shop/reservation-words";
import { chatOrderWords } from "../../_shop/chat-order-words";
import { asksWho, useChat, type Chat, type ChatAsk, type ChatEntry } from "../../_shop/use-chat";
import { showView, tookViewFocus, typeDraft, typeFirst, useAnswers, useConversation } from "../../_shop/use-conversation";
import { newDaysLabel, waitingWords, wishDay } from "../../_shop/waiting-words";
import { OrderStep, OrderWords, reserveHref, SentInChat, waitHref } from "./chat-order";
import { StaffForm, StaffMessages } from "./chat-staff";
import { ContactButtons, Note, ReceivedNote } from "./contact";

/** Below 960 px the chat fills the screen and the page waits behind it; on a computer it is a panel beside the page. */
const PHONE = "(max-width: 59.99rem)";

/** The website chat (#1200). Loaded only when the customer first opens it. */
export function ChatWindow({ setup, open, focus }: { setup: ChatSetup; open: boolean; focus: boolean }) {
  const { locale, phone, email } = setup;
  const t = chatWords[locale];
  const chat = useChat(setup);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const latest = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const lastId = chat.entries.at(-1)?.id;
  const seen = useRef(lastId);
  const contact = { phone: phone ?? "", email: email ?? "" };
  const staff = useConversation();
  useAnswers({ open, known: setup.wrote });
  const hasConversation = staff.status === "open";
  const toStaff = chat.entries.findLast((entry) => entry.kind === "start")?.start.writeToStaff;
  const country = toStaff?.country;
  const promise = toStaff?.promise[locale] ?? "";
  /** Writing to staff is offered while it works: in the conversation, or in the form when there is none. */
  const write = (hasConversation ? staff.conversation.canWrite : country) ? () => showView(hasConversation ? "messages" : "form") : undefined;
  /** From an order, with a message that the customer reads and sends. What they had written stays. */
  const writeAbout = write && ((message: string) => {
    const add = (before: string) => before.includes(message) ? before : [before.trim(), message].filter(Boolean).join("\n");
    if (hasConversation) typeDraft(add(staff.draft));
    else typeFirst({ message: add(staff.typed.message), phone: staff.typed.phone || chat.who.mobile, name: staff.typed.name || chat.who.customerName });
    write();
  });
  const naming = !!chat.order && asksWho(chat.order);
  const view = staff.view === "messages" && hasConversation ? "messages" : staff.view === "form" && country ? "form" : "assistant";
  const { focus: viewFocus } = staff;

  // The form and the messages take the focus themselves.
  useEffect(() => {
    if (!viewFocus || view !== "assistant") return;
    heading.current?.focus();
    tookViewFocus();
  }, [viewFocus, view]);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      if (window.matchMedia(PHONE).matches) element.showModal();
      else {
        // `show()` moves the focus into the panel. Drawn again on a new page, it must leave the customer where they are.
        const before = document.activeElement;
        const header = document.querySelector(".sato-header")?.getBoundingClientRect().bottom ?? 0;
        element.style.setProperty("--sato-chat-header", `${Math.max(0, Math.round(header))}px`);
        element.show();
        if (!focus && document.activeElement !== before) {
          if (before instanceof HTMLElement && before !== document.body) before.focus({ preventScroll: true });
          else (document.activeElement as HTMLElement | null)?.blur();
        }
      }
    }
    if (!open) {
      if (element.open) element.close();
      restoreChatFocus();
    }
    if (open && focus) {
      heading.current?.focus();
      tookFocus();
    }
  }, [open, focus]);

  // A long answer starts at the top, under the question it answers, so nobody has to scroll back up.
  useEffect(() => {
    const answer = latest.current;
    const top = (answer?.previousElementSibling ?? answer) as HTMLElement | null;
    // Only the conversation moves: `scrollIntoView` would also move the window and the page behind it.
    // A greeting that comes late goes first, so only a new last entry moves the conversation.
    // A refusal has the focus, and so is in view already: its answer would push it below the window.
    const refused = !!answer?.contains(document.activeElement) && !!document.activeElement?.hasAttribute("data-refusal");
    // What was pressed or typed in can be gone, such as the question field while the name is asked.
    if (lastId !== seen.current && answer && (document.activeElement === document.body || document.activeElement === dialog.current)) (answer.querySelector<HTMLElement>("[data-step]") ?? answer).focus({ preventScroll: true });
    if (lastId !== seen.current && top && log.current && !refused) {
      log.current.scrollTop = top.offsetTop - 8;
      // With large text the whole window scrolls instead (sato.css).
      if (dialog.current) dialog.current.scrollTop = log.current.offsetTop + top.offsetTop - 8;
    }
    seen.current = lastId;
  }, [lastId]);
  // The form and the summary take each other's place in the same answer: it starts at its top again.
  const wasNaming = useRef(naming);
  useEffect(() => {
    if (naming !== wasNaming.current && latest.current && log.current) {
      log.current.scrollTop = latest.current.offsetTop - 8;
      if (dialog.current) dialog.current.scrollTop = log.current.offsetTop + latest.current.offsetTop - 8;
    }
    wasNaming.current = naming;
  }, [naming]);
  // The conversation with the assistant is drawn again after the other views: it opens at its last answer.
  useEffect(() => {
    if (view === "assistant" && log.current && latest.current) log.current.scrollTop = latest.current.offsetTop - 8;
  }, [view]);

  const ask = (asked: ChatAsk) => void chat.ask(asked);
  const send = (event: FormEvent) => {
    event.preventDefault();
    ask({ question: chat.typed });
  };
  const lastAnswer = chat.entries.findLast((entry) => entry.kind === "answer" || entry.kind === "sent")?.id;

  return <dialog ref={dialog} id="sato-chat" className="sato-chat" aria-labelledby="sato-chat-title" aria-describedby="sato-chat-greeting"
    onClose={() => closeChat()} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); closeChat(); } }}>
    <header className="sato-chat-top">
      <div><h2 id="sato-chat-title" ref={heading} tabIndex={-1}>{t.title}</h2><p>{view === "assistant" ? t.automatic : t.staff}</p></div>
      {phone ? <a className="sato-chat-call" href={`tel:${phone}`}>{t.call}</a> : email && <a className="sato-chat-call" href={`mailto:${email}`}>{t.email}</a>}
      <button type="button" className="sato-chat-close" onClick={() => closeChat()}>{t.close}</button>
    </header>
    {hasConversation && <nav className="sato-chat-tabs" aria-label={t.tabs}>
      <button type="button" aria-current={view === "assistant" ? "true" : undefined} onClick={() => showView("assistant")}>{t.tabAssistant}</button>
      <button type="button" aria-current={view === "messages" ? "true" : undefined} onClick={() => showView("messages")}>{t.tabMessages}{staff.conversation.unseen > 0 && view !== "messages" && <em>{t.unseen(staff.conversation.unseen)}</em>}</button>
    </nav>}
    {view === "messages" && <StaffMessages setup={setup} promise={promise} />}
    {view === "form" && country && <StaffForm setup={setup} country={country} promise={promise} asked={askedBot(chat.entries)} />}
    {view === "assistant" && <>
      <div ref={log} className="sato-chat-log" role="log" aria-live="polite" aria-relevant="additions">
        {chat.entries.map((entry, index) => <Entry key={entry.id} entry={entry} first={chat.entries.findIndex((item) => item.kind === "start") === index}
          latest={entry.id === lastAnswer ? latest : undefined} t={t} locale={locale} contact={contact} ask={ask} write={write} writeAbout={writeAbout} chat={chat} rate={chat.rate} />)}
      </div>
      <div role="alert" className="sato-chat-problem">{chat.problem?.order ? chat.order?.unsure ? <ReceivedNote locale={locale} contact={contact} /> : <OrdersOff locale={locale} /> : chat.problem && <Problem kind={chat.problem.kind} t={t} contact={contact} locale={locale} retry={chat.problem.start ? chat.retryStart : undefined} />}</div>
      {!naming && <form className="sato-chat-form" onSubmit={send}>
        <label htmlFor="sato-chat-question" className="sr-only">{t.question}</label>
        <input id="sato-chat-question" name="question" value={chat.typed} onChange={(event) => chat.setTyped(event.target.value)} placeholder={t.question} maxLength={500} autoComplete="off" enterKeyHint="send" aria-describedby="sato-chat-no-names" />
        <button type="submit" className="sato-button" aria-disabled={chat.sending || undefined}>{chat.sending ? t.sending : t.send}</button>
        <p id="sato-chat-no-names">{t.noNames}</p>
      </form>}
      {write && <div className="sato-chat-end"><button type="button" className="sato-chat-link" onClick={write}>{t.write}</button></div>}
    </>}
  </dialog>;
}

/** Reservations in the chat were turned off while one was open. Its details stay on the screen. */
const OrdersOff = ({ locale }: { locale: Locale }) => <div className="sato-note sato-note-bad">
  <p>{chatOrderWords[locale].off}</p>
  <Link className="sato-button sato-quiet" href={reserveHref(locale)} prefetch={false} onClick={leaveChatForPage}>{chatOrderWords[locale].page}</Link>
</div>;

/** The last ten questions with the topic each one reached, for staff. What the bot answered is not sent: the shop does not take it from a browser. */
const askedBot = (entries: ChatEntry[]) => entries.flatMap((entry, index): Array<{ question: string; topic: string | null }> => {
  const next = entries[index + 1];
  if (entry.kind !== "me" || next?.kind !== "answer") return [];
  const { topic, order, blocks, orderStopped } = next.answer;
  const before = entries.slice(0, index).findLast((item) => item.kind !== "me");
  // Of a reservation only its first words (#1210): the presses after them say nothing to staff.
  if ((order && !blocks.length) || orderStopped) return order && !(before?.kind === "answer" && before.answer.order) ? [{ question: entry.text.slice(0, 500), topic: ORDER_TRAIL_TOPIC }] : [];
  return [{ question: entry.text.slice(0, 500), topic }];
}).slice(-10);

type EntryProps = { /** Opens the form or the conversation with staff. Missing while nobody can write to them. */ write?: () => void; t: ChatWords; locale: Locale; contact: { phone: string; email: string }; ask: (asked: ChatAsk) => void };

function Entry({ entry, first, latest, rate, chat, writeAbout, ...props }: EntryProps & { chat: Chat; writeAbout?: (message: string) => void; entry: ChatEntry; first: boolean; latest?: RefObject<HTMLDivElement | null>; rate: (id: number, helped: boolean) => void }) {
  const { t, contact } = props;
  if (entry.kind === "me") return <p className="sato-chat-me"><span className="sr-only">{t.you}: </span>{entry.text}</p>;
  if (entry.kind === "start") {
    const { greeting, notice, questions } = entry.start;
    return <div className="sato-chat-answer">
      {notice && <p className="sato-note">{notice}</p>}
      <p className="sato-chat-who">{t.assistant}</p>
      <p id={first ? "sato-chat-greeting" : undefined}>{greeting}</p>
      <Next buttons={questions} {...props} />
    </div>;
  }
  if (entry.kind === "sent") return <div className="sato-chat-answer" ref={latest}>
    <SentInChat sent={entry.sent} locale={entry.locale} another={chat.order ? undefined : () => props.ask({ draft: {}, label: chatOrderWords[entry.locale].another })} />
  </div>;
  const { answer, helped } = entry;
  const open = chat.order?.entry === entry.id ? chat.order : undefined;
  // The form and the summary show only while they are open. Nothing is left of them.
  if (!open && answer.order?.step === "details" && !entry.lost && !answer.blocks.length && !answer.order.notes.length && !answer.next.length && !answer.staff) return null;
  return <div className="sato-chat-answer" ref={latest} tabIndex={-1}>
    <p className="sato-chat-who">{t.assistant}</p>
    {entry.refused && <Note bad text={reservationWords[entry.locale].notSent} />}
    {entry.received && <ReceivedNote locale={entry.locale} contact={contact} />}
    {answer.blocks.map((block, index) => <Block key={index} block={block} t={t} locale={entry.locale} contact={contact} />)}
    {answer.order && <OrderWords turn={answer.order} locale={entry.locale} lost={entry.lost} changedSize={entry.changedSize} canWrite={!!props.write} open={!!open} />}
    {open && <OrderStep chat={chat} order={open} contact={contact} write={writeAbout} />}
    {answer.orderStopped && !entry.received && <p>{chatOrderWords[entry.locale].stopped}</p>}
    <Next buttons={answer.next} {...props} />
    {answer.staff && <Person {...props} />}
    {answer.askHelped && <Helped answer={answer} helped={helped} rate={(value) => rate(entry.id, value)} {...props} />}
  </div>;
}

/** The ways to a person: write here when staff answer here, and call. */
function Person({ write, t, locale, contact }: EntryProps) {
  if (!write) return <ContactButtons locale={locale} {...contact} main />;
  return <div className="sato-contact-buttons">
    <button type="button" className="sato-button" onClick={write}>{t.write}</button>
    {contact.phone && <a className="sato-button sato-quiet" href={`tel:${contact.phone}`}>{t.call} <span>{formatPhone(contact.phone)}</span></a>}
  </div>;
}

/** The next steps. A link leaves the chat for the page, also on a computer, where the panel would cover it. */
function Next({ buttons, locale, ask }: EntryProps & { buttons: Button[] }) {
  if (buttons.length === 0) return null;
  const href = (button: Extract<Button, { kind: "link" }>) => button.page === "reserve" ? reserveHref(locale, button) : button.page === "picker" ? pickerPagePath(locale) : `/${locale}/${button.page === "how" ? "how-it-works" : "about"}`;
  return <ul className="sato-chat-next">
    {buttons.map((button) => <li key={button.kind === "wait" ? `wait-${button.date}` : `${button.kind}-${button.label}`}>
      {button.kind === "wait"
        ? <Link className="sato-button" href={waitHref(locale, button)} prefetch={false} onClick={leaveChatForPage}>{button.date ? waitingWords[locale].ask(wishDay(button.date, locale)) : newDaysLabel({ coming: !!button.coming }, locale)}</Link>
        : button.kind === "link"
        ? <Link className="sato-button" href={href(button)} prefetch={false} onClick={leaveChatForPage}>{button.label}</Link>
        : button.kind === "order"
        ? <button type="button" className="sato-button" onClick={() => ask({ draft: button.draft, label: button.label })}>{button.label}</button>
        : <button type="button" className="sato-button sato-quiet" onClick={() => ask({ topic: button.topic, productId: button.productId, label: button.label })}>{button.label}</button>}
    </li>)}
  </ul>;
}

function Helped({ answer, helped, rate, ...props }: EntryProps & { answer: ChatAnswer; helped?: boolean; rate: (helped: boolean) => void }) {
  const { t, contact, write } = props;
  if (helped === true) return <p className="sato-chat-helped">{t.thanks}</p>;
  if (helped === false) return <div className="sato-chat-helped"><p>{write ? t.sorryWrite : contact.phone ? t.sorry : contact.email ? t.sorryEmail : t.sorryAlone}</p>{!answer.staff && <Person {...props} />}</div>;
  return <div className="sato-chat-helped" role="group" aria-label={t.helped}>
    <p>{t.helped}</p>
    <div><button type="button" className="sato-button sato-quiet" onClick={() => rate(true)}>{t.yes}</button><button type="button" className="sato-button sato-quiet" onClick={() => rate(false)}>{t.no}</button></div>
  </div>;
}

function Problem({ kind, t, contact, locale, retry }: { kind: "offline" | "busy" | "off" | "other"; t: ChatWords; contact: { phone: string; email: string }; locale: Locale; retry?: () => void }) {
  const line: ReactNode = kind === "offline" ? t.offline : kind === "busy" ? t.busy(contact.phone ? formatPhone(contact.phone) : null) : kind === "off" ? `${t.off}${contact.phone ? ` ${t.offHelp}` : contact.email ? ` ${t.offHelpEmail}` : ""}` : t.other;
  return <div className="sato-note sato-note-bad">
    <p>{line}</p>
    {retry && kind !== "off" && <button type="button" className="sato-button sato-quiet" onClick={retry}>{t.tryAgain}</button>}
    {kind === "off" && <ContactButtons locale={locale} {...contact} main />}
  </div>;
}

/** One part of an answer, drawn the same way in Finnish and English. */
function Block({ block, t, locale, contact }: { block: ChatBlock; t: ChatWords; locale: Locale; contact: { phone: string; email: string } }) {
  const day = (date: string) => formatStorefrontDate(date, locale, { day: "numeric", month: locale === "fi" ? "numeric" : "short" });
  switch (block.kind) {
    case "text": return <p>{block.text}</p>;
    case "berries": return <ul className="sato-chat-rows">{block.items.map((item) => <li key={item.productId}>
      {item.imageUrl && <Image src={item.imageUrl} alt="" width={56} height={56} unoptimized />}
      <span><strong>{item.name}</strong><span>{formatLitres(item.volumeMl, locale)} l: {price(item.priceCents, locale)}</span></span>
      <span>{item.state === "available" ? `${t.available}${item.from ? `, ${t.starts(day(item.from))}` : ""}` : item.state === "full" ? `${t.full}${item.from ? `, ${t.starts(day(item.from))}` : ""}` : item.state === "nodays" ? t.noDays : item.state === "upcoming" ? `${t.coming}${item.from ? ` ${t.from(day(item.from))}` : ""}` : item.state === "paused" ? t.paused : item.state === "ask" ? t.byAsk : t.over}</span>
    </li>)}</ul>;
    case "prices": return <>{block.items.map((item) => <div key={item.productId} className="sato-chat-group">
      <p><strong>{item.name}</strong></p>
      <ul className="sato-chat-rows">{item.sizes.map((size) => <li key={size.volumeMl}><span>{formatLitres(size.volumeMl, locale)} l: <strong>{price(size.priceCents, locale)}</strong></span><span>{pricePerLitre(size, locale)}</span></li>)}</ul>
    </div>)}</>;
    case "days": return <div className="sato-chat-group">
      <p><strong>{block.name}</strong></p>
      <ul className="sato-chat-rows">{block.items.map((item) => <li key={item.date} className={item.reason ? "sato-chat-off" : undefined}>
        <span>{item.reason ? shortDay(item.date, locale) : <strong>{shortDay(item.date, locale)}</strong>}</span>
        <span>{item.reason === "full" ? t.full : item.reason === "closed" ? t.closed : item.reason === "few" ? t.few(formatLitres(item.remainingMl, locale)) : t.left(formatLitres(item.remainingMl, locale))}</span>
      </li>)}</ul>
    </div>;
    case "place": return <div className="sato-chat-group"><p><strong>{block.name}</strong></p><p>{[block.address, byTime(block.time, locale)].filter(Boolean).join(", ")}</p>{block.note && <p>{block.note}</p>}</div>;
    case "contact": return <div className="sato-chat-group">{block.hours && <p>{block.hours}</p>}<ContactButtons locale={locale} phone={block.phone ?? contact.phone} email={block.email ?? contact.email} main /></div>;
  }
}
