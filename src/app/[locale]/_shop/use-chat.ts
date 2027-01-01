"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { ChatAnswer, ChatOpening, OrderDraft, OrderTurn, TopicKey } from "@/domain/chat";
import type { SentOrder } from "@/domain/orders";
import type { PaymentMethod } from "@/domain/payment-methods";
import { readPhone } from "@/domain/phone-number";
import type { Locale } from "@/lib/format";
import { canTakeSeveral } from "./catalog";
import { callChat, type ChatProblem, type Reply } from "./chat-call";
import { chatOrderWords } from "./chat-order-words";
import type { ChatSetup } from "./chat-place";
import { localizeServerFieldErrors, validateReservationFields } from "./order-form-validation";
import { reservationWords, type ShownSize } from "./reservation-words";
import { isChangedSize, loadProductsNow } from "./send-reservation";

/** What was said. An answer keeps the language it was asked in, also after the page changes language. */
export type ChatEntry =
  | { id: number; kind: "start"; start: ChatOpening }
  | { id: number; kind: "me"; text: string }
  | { id: number; kind: "answer"; answer: ChatAnswer; locale: Locale; helped?: boolean; /** The shop refused the last button for this reason. */ lost?: OrderLost; /** The litres of the size had changed, so the amount is asked again. */ changedSize?: ChangedSize; /** Stopped after a lost answer, so the shop may have the reservation. */ received?: boolean; /** The shop refused the last button and has nothing more to reserve. */ refused?: boolean }
  | { id: number; kind: "sent"; sent: SentFromChat; locale: Locale };

/** A reservation made here. The receipt has no quantity and no phone number. */
export type SentFromChat = { receipt: SentOrder; quantity: number; mobile: string; paymentMethods: PaymentMethod[] };
/** `now` is missing when the shop's sizes could not be read again. */
export type ChangedSize = { was: ShownSize; now?: ShownSize };
export type OrderLost = { why: "full" | "closed" | "today" | "gone"; date: string };
const LOST: Partial<Record<string, OrderLost["why"]>> = { SOLD_OUT: "full", CAPACITY_CHANGED: "full", DATE_CLOSED: "closed", SAME_DAY_CUTOFF: "today", NOT_AVAILABLE: "gone" };

/** Who the reservation is for. It stays in the page's memory and is sent only with the last button. */
export type OrderTyped = { customerName: string; mobile: string; streetAddress: string; postalCode: string; /** Undefined until it is touched: the shop's usual city. */ city?: string };
export type OrderField = keyof OrderTyped;
export type OrderProblem = "no answer" | "limit" | "off" | "paused" | "received" | "preview" | "other";

/** The open reservation (#1210). */
export type OpenOrder = {
  turn: OrderTurn;
  /** The entry that shows the open step, in its language. */
  entry: number;
  locale: Locale;
  /** One for each reservation, as on the reservation page, so a change after a lost answer never makes a second one. */
  key: string;
  /** An answer to the last button was lost: the shop may have the reservation. */
  unsure: boolean;
  /** The total price in the summary that the shop refused, because the price or the litres of the size had changed (#1365). */
  wasCents?: number;
  /** The name form was filled in. */
  named: boolean;
  /** What the form had before "Change", for "Back". */
  before?: OrderTyped;
  errors: Partial<Record<OrderField, string>>;
  problem?: OrderProblem;
  /** Where the focus goes after a press. */
  focus?: "step" | "wrong" | "problem";
};

/** A question typed, or a button pressed: its label is what the customer said. */
export type ChatAsk = { question: string } | { topic: string; productId?: string; label: string } | { draft: OrderDraft; label: string };

/**
 * The conversation lives as long as the page's scripts: it stays when the customer moves to another page or language and
 * is gone after a reload. Nothing of it is stored in the browser, so the Cookies page stays true. Every page draws its own window,
 * so an answer that comes after a page change still reaches the window on the new page.
 */
type Memory = { entries: ChatEntry[]; typed: string; next: number; sending: boolean; problem?: { kind: ChatProblem; start?: boolean; /** Only reservations are turned off. */ order?: boolean }; order?: OpenOrder; /** The key of a reservation stopped after a lost answer: the next one uses it, so a second one is never made unnoticed. */ unsureKey?: string; who: OrderTyped };
const NOBODY: OrderTyped = { customerName: "", mobile: "", streetAddress: "", postalCode: "" };
const EMPTY: Memory = { entries: [], typed: "", next: 1, sending: false, who: NOBODY };
let memory = EMPTY;
const listeners = new Set<() => void>();
const set = (patch: Partial<Memory>) => { memory = { ...memory, ...patch }; listeners.forEach((listener) => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function forgetChatMemoryForTests() { memory = EMPTY; }

/** The key to keep when a reservation stops. "We may already have your reservation" has told the customer, so then the next one is meant. */
const keyToKeep = (open: OpenOrder | undefined) => open ? open.unsure && open.problem !== "received" ? open.key : undefined : memory.unsureKey;
const setOrder = (patch: Partial<OpenOrder>) => { if (memory.order) set({ order: { ...memory.order, ...patch } }); };

function wrongFields(who: OrderTyped, { turn, locale }: OpenOrder) {
  if (turn.step !== "details") return {};
  const { draft, country, usualCity } = turn, t = reservationWords[locale];
  const { customerName, mobile, streetAddress, postalCode, city } = validateReservationFields({ ...who, city: who.city ?? usualCity, email: "", productId: draft.productId ?? "", packageId: "-", fulfillmentDate: draft.date ?? "", fulfillmentMethod: draft.method ?? "PICKUP" }, locale, country);
  const found = {
    ...(customerName && { customerName: who.customerName.trim() ? customerName : t.enterName }), ...(mobile && { mobile: who.mobile.trim() ? mobile : t.enterMobile }),
    ...(streetAddress && { streetAddress: who.streetAddress.trim() ? streetAddress : t.enterThis }), ...(postalCode && { postalCode }), ...(city && { city }),
  };
  return found as Partial<Record<OrderField, string>>;
}
/** Whether the last step shows the form, or the summary. */
export const asksWho = ({ turn, named }: OpenOrder) => turn.step === "details" && !named;

/** The chat window's state and calls (#1200). The look draws it. */
export function useChat({ locale, preview }: ChatSetup) {
  const { entries, typed, problem, sending, order, who } = useSyncExternalStore(subscribe, () => memory, () => EMPTY);

  const startUrl = `/api/public/chat/start?locale=${locale}${preview ? "&preview=1" : ""}`;
  const showStart = useCallback((reply: Reply<ChatOpening>) => {
    if (!reply.ok) return set({ problem: { kind: reply.problem, start: true } });
    // Only once, also when two windows asked at the same time.
    if (memory.entries.some((entry) => entry.kind === "start")) return set({ problem: undefined });
    set({ problem: undefined, entries: [{ id: memory.next, kind: "start", start: reply.data }, ...memory.entries], next: memory.next + 1 });
  }, []);

  useEffect(() => {
    if (memory.entries.some((entry) => entry.kind === "start")) return;
    let live = true;
    void callChat<ChatOpening>(startUrl).then((reply) => { if (live) showStart(reply); });
    return () => { live = false; };
  }, [startUrl, showStart]);

  const setTyped = (text: string) => set({ typed: text });

  /** Sends a question. The customer's words and the answer appear together, so nothing is shown that was not sent. */
  async function ask(asked: ChatAsk, { focus = false, silent = false, lost, wasCents, changedSize }: { /** A press in the open step, which goes away: the focus goes to the next one. */ focus?: boolean; /** Read again after a refusal: the customer said nothing. */ silent?: boolean; lost?: OrderLost; wasCents?: number; changedSize?: ChangedSize } = {}) {
    if (memory.sending) return false;
    const question = "question" in asked ? asked.question.trim() : "";
    if ("question" in asked && !question) return false;
    set({ sending: true });
    const open = memory.order;
    const body = "draft" in asked ? { locale, draft: asked.draft } : "question" in asked ? { locale, question, ...open && { draft: open.turn.draft } } : { locale, ...open && { draft: open.turn.draft }, topic: asked.topic, ...asked.productId ? { productId: asked.productId } : {} };
    const reply = await callChat<ChatAnswer>("/api/public/chat/questions", { method: "POST", body: JSON.stringify({ ...body, ...preview ? { preview: true } : {} }) });
    if (!reply.ok) {
      set({ sending: false, problem: { kind: reply.problem, order: reply.problem === "off" && "draft" in body } });
      return false;
    }
    const entry = memory.next + 1, refused = !!lost || wasCents !== undefined;
    const said: ChatEntry[] = [
      ...silent ? [] : [{ id: memory.next, kind: "me" as const, text: "question" in asked ? question : asked.label }],
      { id: entry, kind: "answer", answer: reply.data, locale, lost, changedSize: reply.data.order?.step === "amount" ? changedSize : undefined, refused: refused && !reply.data.order, received: !refused && !reply.data.order && open?.unsure },
    ];
    const turn = reply.data.order;
    // Kept until the summary shows it, also when another day must be chosen first. Other litres have their own price, and one that came back is no news.
    const sameBerries = turn?.draft.productId === open?.turn.draft.productId && turn?.draft.volumeMl === open?.turn.draft.volumeMl;
    const next: OpenOrder | undefined = turn && {
      wasCents: !sameBerries ? undefined : wasCents ?? (open?.wasCents === turn.berry?.size?.priceCents ? undefined : open?.wasCents),
      key: open?.key ?? memory.unsureKey ?? crypto.randomUUID(), unsure: open?.unsure ?? !!memory.unsureKey, named: open?.named ?? Object.values(memory.who).some(Boolean),
      turn, entry, locale, errors: {}, focus: !focus ? undefined : wasCents !== undefined && turn.step === "details" ? "problem" : "step",
    };
    // A delivery chosen later needs the address first. Only "Continue" closes the form, never typing in it.
    if (next && Object.keys(wrongFields(memory.who, next)).length) next.named = false;
    // What the customer typed while waiting is the next question: keep it.
    const sent = "question" in asked && memory.typed.trim() === question;
    set({ sending: false, problem: undefined, entries: [...memory.entries, ...said], next: memory.next + 2, order: next, unsureKey: next ? undefined : keyToKeep(open), ...sent ? { typed: "" } : {} });
    return true;
  }

  /** Says something without asking the shop. */
  const say = (text: string, answer: Omit<Extract<ChatEntry, { kind: "answer" }>, "id"> | Omit<Extract<ChatEntry, { kind: "sent" }>, "id">) =>
    ({ entries: [...memory.entries, { id: memory.next, kind: "me", text }, { ...answer, id: memory.next + 1 }] as ChatEntry[], next: memory.next + 2 });

  function stopOrder() {
    if (memory.sending || !memory.order) return;
    const { locale: spoken, unsure } = memory.order, unsureKey = keyToKeep(memory.order);
    set({ ...say(chatOrderWords[spoken].stop, { kind: "answer", locale: spoken, received: unsure, answer: { topic: null, blocks: [], next: [], staff: false, askHelped: false, orderStopped: true } }), order: undefined, unsureKey, problem: undefined });
  }

  const typeWho = (field: OrderField, value: string) => { set({ who: { ...memory.who, [field]: value } }); setOrder({ errors: { ...memory.order?.errors, [field]: undefined } }); };
  /** Not while an answer is on its way: it would close the form again. */
  const changeWho = () => { if (!memory.sending) setOrder({ named: false, before: memory.who, problem: undefined, focus: "step" }); };
  /** From the form to the summary. */
  function confirmWho() {
    if (!memory.order) return;
    const errors = wrongFields(memory.who, memory.order);
    setOrder(Object.keys(errors).length ? { errors, focus: "wrong" } : { errors, named: true, before: undefined, focus: "step" });
  }
  /** Out of the form: to the summary it was opened from, or to pickup or delivery. */
  function backFromWho() {
    const open = memory.order;
    if (!open || memory.sending) return;
    if (open.before) {
      set({ who: open.before });
      return setOrder({ named: true, before: undefined, errors: {}, focus: "step" });
    }
    void ask({ draft: { ...open.turn.draft, method: undefined }, label: "" }, { focus: true, silent: true });
  }

  /** The last button. Only this makes a reservation. */
  async function sendOrder() {
    const open = memory.order;
    if (memory.sending || !open || open.turn.step !== "details" || !open.turn.berry?.size) return;
    if (preview) return setOrder({ problem: "preview", focus: "problem" });
    const { draft, berry: { size }, country, usualCity, paymentMethods } = open.turn;
    const { customerName, streetAddress, postalCode, city = usualCity } = memory.who;
    const mobile = readPhone(memory.who.mobile, country).saved ?? memory.who.mobile;
    set({ sending: true, problem: undefined });
    setOrder({ problem: undefined });
    const reply = await callChat<SentOrder>("/api/public/chat/orders", { method: "POST", body: JSON.stringify({
      locale: open.locale, productId: draft.productId, packageId: size.packageId, quantity: size.quantity, fulfillmentDate: draft.date, fulfillmentMethod: draft.method, customerName, mobile, idempotencyKey: open.key,
      shownSubtotalCents: size.priceCents, shownVolumeMl: size.packageMl * size.quantity,
      ...draft.method === "DELIVERY" ? { streetAddress, postalCode, city } : {},
    }) });
    const otherSize = !reply.ok && isChangedSize(reply.code);
    const now = otherSize ? (await loadProductsNow(open.locale))?.find(({ id }) => id === draft.productId)?.packages.find(({ id }) => id === size.packageId) : undefined;
    set({ sending: false });
    if (reply.ok) return set({ ...say(reservationWords[open.locale].send, { kind: "sent", locale: open.locale, sent: { receipt: reply.data, quantity: size.quantity, mobile, paymentMethods } }), order: undefined });
    const why = LOST[reply.code ?? ""];
    const changedSize = otherSize ? { was: { volumeMl: size.packageMl, priceCents: size.priceCents / size.quantity, quantity: size.quantity }, now: now && { ...now, quantity: canTakeSeveral(now) ? size.quantity : 1 } } : undefined;
    // The shop says what it has now, with everything typed kept.
    if ((why || otherSize) && await ask({ draft, label: "" }, { focus: true, silent: true, lost: why && { why, date: draft.date! }, wasCents: otherSize ? size.priceCents : undefined, changedSize })) return;
    const errors = Object.fromEntries(Object.entries(localizeServerFieldErrors(reply.fieldErrors, open.locale, country)).filter(([field]) => field in { ...NOBODY, city: "" }));
    if (Object.keys(errors).length) return setOrder({ named: false, errors, focus: "wrong" });
    // A failure inside the shop can come after the reservation was saved.
    const problem: OrderProblem = reply.problem === "offline" || !reply.code || reply.code === "INTERNAL_ERROR" ? "no answer" : reply.problem === "busy" ? "limit" : reply.problem === "off" ? "off" : reply.code === "SHOP_PAUSED" ? "paused" : reply.code === "IDEMPOTENCY_CONFLICT" ? "received" : "other";
    setOrder({ problem, focus: "problem", ...(problem === "no answer" || problem === "received") && { unsure: true } });
  }

  /** "Did this help?" Only counted, so a failure says nothing. A preview of a look sends nothing (#1200). */
  function rate(id: number, helped: boolean) {
    const entry = memory.entries.find((item) => item.id === id);
    if (entry?.kind !== "answer" || entry.helped !== undefined) return;
    set({ entries: memory.entries.map((item) => item.id === id ? { ...entry, helped } : item) });
    if (preview || !entry.answer.topic) return;
    void callChat("/api/public/chat/feedback", { method: "POST", body: JSON.stringify({ locale: entry.locale, topic: entry.answer.topic satisfies TopicKey, helped }) });
  }

  return {
    entries, typed, setTyped, problem, sending, ask, rate, order, who, stopOrder, typeWho, changeWho, confirmWho, backFromWho, sendOrder, tookOrderFocus: () => setOrder({ focus: undefined }), retryStart: () => void callChat<ChatOpening>(startUrl).then(showStart),
  };
}
export type Chat = ReturnType<typeof useChat>;
