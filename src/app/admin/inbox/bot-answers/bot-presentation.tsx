import { Check, CirclePause, Languages } from "lucide-react";
import { chatWords } from "@/app/[locale]/_shop/chat-words";
import { price, pricePerLitre, shortDay } from "@/app/[locale]/_shop/reservation-words";
import { newDaysLabel, waitingWords, wishDay } from "@/app/[locale]/_shop/waiting-words";
import type { ChatBlock, ChatButton } from "@/domain/chat";
import { formatPhone } from "@/domain/phone-number";
import { formatLitres, formatStorefrontDate, type Locale } from "@/lib/format";
import { AdminBadge } from "../../ui/admin-controls";
import type { AnswerItem } from "./bot-requests";

/** Where staff change the facts of a live answer. */
const SOURCES: Record<string, string> = {
  now: "Products and Availability", price: "Products", days: "Availability", berry: "Products and Availability",
  pickup: "Settings: pickup place", pay: "Settings: payment methods", picker: "Settings: page “Become a picker”", season: "Seasons", contact: "Settings: shop details",
};
export const LANGUAGE = { fi: "Finnish", en: "English" } as const;

/** An unfinished answer may have only its Finnish question. */
export const answerName = ({ question }: Pick<AnswerItem, "question">) => question.en || question.fi;
export const sourceOf = ({ key, kind, changed }: AnswerItem) => kind === "live" ? SOURCES[key] ?? "The shop’s data" : kind === "off" ? "Words only" : kind === "own" || changed ? "Your own text" : "Ready text";
/** Of those who answered "Did this help?". */
export const helpedShare = ({ helped, notHelped }: AnswerItem) => helped + notHelped ? `${Math.round(helped * 100 / (helped + notHelped))} %` : "–";
/** "English", or "Finnish and English" of an answer that has only its question. */
export const missingLanguages = ({ missing }: AnswerItem) => missing.map((locale) => LANGUAGE[locale]).join(" and ");

export function AnswerBadge({ answer }: { answer: AnswerItem }) {
  if (answer.missing.length) return <AdminBadge tone="needs" icon={<Languages aria-hidden="true" />}>{missingLanguages(answer)} missing</AdminBadge>;
  return answer.enabled ? <AdminBadge tone="good" icon={<Check aria-hidden="true" />}>On</AdminBadge> : <AdminBadge tone="needs" icon={<CirclePause aria-hidden="true" />}>Off</AdminBadge>;
}

/** What the customer reads, in the words of the chat window but in the admin's own look. */
export function Say({ blocks, locale }: { blocks: ChatBlock[]; locale: Locale }) {
  return <div className="ui-bot-say" lang={locale}>{blocks.map((block, index) => <Block key={index} block={block} locale={locale} />)}</div>;
}

const Rows = ({ rows }: { rows: Array<{ id: string; left: React.ReactNode; right: string }> }) => <ul>{rows.map(({ id, left, right }) => <li key={id}><span>{left}</span><span>{right}</span></li>)}</ul>;

function Block({ block, locale }: { block: ChatBlock; locale: Locale }) {
  const t = chatWords[locale];
  const day = (date: string) => formatStorefrontDate(date, locale, { day: "numeric", month: locale === "fi" ? "numeric" : "short" });
  switch (block.kind) {
    case "text": return <p>{block.text}</p>;
    case "berries": return <Rows rows={block.items.map((item) => ({
      id: item.productId, left: <><strong>{item.name}</strong> {formatLitres(item.volumeMl, locale)} l: {price(item.priceCents, locale)}</>,
      right: item.state === "available" ? `${t.available}${item.from ? `, ${t.starts(day(item.from))}` : ""}` : item.state === "full" ? `${t.full}${item.from ? `, ${t.starts(day(item.from))}` : ""}` : item.state === "upcoming" ? `${t.coming}${item.from ? ` ${t.from(day(item.from))}` : ""}` : item.state === "paused" ? t.paused : item.state === "ask" ? t.byAsk : t.over,
    }))} />;
    case "prices": return <>{block.items.map((item) => <div key={item.productId}><strong>{item.name}</strong><Rows rows={item.sizes.map((size) => ({ id: String(size.volumeMl), left: <>{formatLitres(size.volumeMl, locale)} l: <strong>{price(size.priceCents, locale)}</strong></>, right: pricePerLitre(size, locale) }))} /></div>)}</>;
    case "days": return <div><strong>{block.name}</strong><Rows rows={block.items.map(({ date, reason, remainingMl }) => ({
      id: date, left: shortDay(date, locale),
      right: reason === "full" ? t.full : reason === "closed" ? t.closed : reason === "few" ? t.few(formatLitres(remainingMl, locale)) : t.left(formatLitres(remainingMl, locale)),
    }))} /></div>;
    case "place": return <div><strong>{block.name}</strong><p>{[block.address, block.time].filter(Boolean).join(", ")}</p>{block.note && <p>{block.note}</p>}</div>;
    case "contact": return <>{[block.hours, block.phone && formatPhone(block.phone), block.email].filter(Boolean).map((line) => <p key={line}>{line}</p>)}</>;
  }
}

/** The button under an answer, as the customer reads it. */
export const buttonLabel = (button: ChatButton, locale: Locale) => button.kind !== "wait" ? button.label : button.date ? waitingWords[locale].ask(wishDay(button.date, locale)) : newDaysLabel({ coming: !!button.coming }, locale);
/** A day is found as "2027-08-07". */
export const foundWord = (word: string, locale: Locale) => /^\d{4}-\d{2}-\d{2}$/.test(word) ? shortDay(word, locale) : word;

export const times = (count: number) => `${count} ${count === 1 ? "time" : "times"}`;

/** "a, b" in the field, and the words again. */
export const wordsText = (words: string[]) => words.join(", ");
export const readWordsText = (text: string) => text.split(/[,\n]/).map((word) => word.trim()).filter(Boolean);
