"use client";

import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import type { SentOrder } from "@/domain/orders";
import { readPhone } from "@/domain/phone-number";
import { canOrderProduct, canOrderVolume, canTakeSeveral, mostBuckets, newDaysOffer, packageSizes, type PublicProduct } from "./catalog";
import { shopDays } from "./days";
import { localizeServerFieldErrors, validateReservationFields, type ReservationField } from "./order-form-validation";
import { changedSizeText, reservationWords } from "./reservation-words";
import { isChangedSize, loadProductsNow, sendReservation, sendWaitingWish } from "./send-reservation";
import type { ReservationSetup } from "./use-reservation";

/** `wait`: the form of the waiting list for a full day or for any new day (#1209), and `waiting`: after sending it (#1196). */
export type ReservationStep = "berry" | "day" | "details" | "sent" | "wait" | "waiting";
type Typed = { customerName: string; mobile: string; email: string; streetAddress: string; postalCode: string; city: string; notes: string; marketingConsent: boolean };
/** What was sent. The receipt has no quantity and no phone number. */
type Sent = { receipt: SentOrder; productId: string; quantity: number; packageMl: number; mobile: string };
/** A wish sent to the waiting list. The shop answers the same whether it was saved or not. `date` is null for any new day. */
type Waited = { productId: string; quantity: number; packageMl: number; date: string | null; mobile: string };
/** Why the wish was not sent: `busy` too many from this connection, `closed` the list or the berry is closed, `no answer` the shop did not answer. */
export type WaitProblem = "busy" | "closed" | "paused" | "no answer" | "other";

/** Why the day is asked again: the berry or the number was changed, or the shop refused the day. `gone`: the berry or the size is not on sale any more. */
export type LostReason = "berry" | "number" | "full" | "closed" | "today" | "gone";
const LOST_BY_REFUSAL: Partial<Record<string, LostReason>> = { SOLD_OUT: "full", CAPACITY_CHANGED: "full", DATE_CLOSED: "closed", SAME_DAY_CUTOFF: "today", NOT_AVAILABLE: "gone" };

type State = {
  step: ReservationStep;
  /** How many steps before this one Back in the browser goes through. */
  depth: number;
  productId: string;
  packageId: string;
  /** The number of 10 l buckets. Of another size there is always one. */
  buckets: number;
  /** The number typed was more than one day can take. */
  lowered: boolean;
  date: string;
  /** The chosen day that was taken away. */
  lost?: { date: string; why: LostReason };
  /** The chosen size as the page showed it, when the shop has changed its price or litres since (#1365, #1366). */
  was?: { packageId: string; volumeMl: number; priceCents: number; quantity: number };
  /** The list of berries is open on a later step. */
  changing: boolean;
  /** The berry or size was just changed. */
  changed: boolean;
  method: "PICKUP" | "DELIVERY";
  typed: Typed;
  idempotencyKey: string;
  /** The shop has an order with this key and other contents, so nothing more can be sent with it. */
  keyUsed?: boolean;
  /** The berries as they were after a refusal, for the load of the page (its key) that they are newer than. */
  now?: { load: string; products: PublicProduct[] };
  /** Fields that were wrong when the reservation was sent and have not been touched since. The messages follow the language. */
  wrong: ReservationField[];
  serverErrors?: Record<string, string>;
  /** The reservation could not be sent, for a reason that no other day or berry helps. `code` is missing when the shop did not answer. */
  refusal?: { code?: string };
  sent?: Sent;
  /** The full day whose offer is open on the day step (#1196). */
  offer?: string;
  /**
   * The day of the waiting list form, or null for any new day of the harvest `window` (#1209). `key` was last sent with `sent`, the wish as it was then. The server answers a known
   * key with the old place and never says so, so the key is used again only for exactly the same wish.
   */
  wait?: { date: string | null; window?: string; key?: string; sent?: string };
  waitProblem?: WaitProblem;
  waited?: Waited;
  /** The day that had room again when the wish was sent, so it can be reserved at once. Null: the berry has free days now (#1209). */
  roomAgain?: string | null;
};

/** What each step writes on its entry in the browser's history. */
type Entry = { reserveStep?: ReservationStep; reserveDepth?: number };

/**
 * The reservation lives as long as the page is not loaded again, so what was typed is there after a look at another page
 * or a change of language. Only in this tab's memory: the shop stores nothing on the device (`src/lib/browser-storage.ts`).
 * It is written in effects only, so never on the server, where it would be shared between customers.
 */
let kept: State | undefined;
let changingLanguage = false;
/**
 * Where Back or Forward went, until something is pressed. Next.js can draw the page anew for it, and the history is not
 * up to date yet at that moment.
 */
let returningTo: Entry | undefined;
if (typeof window !== "undefined") {
  window.addEventListener("popstate", (event) => { returningTo = event.state ?? undefined; });
  window.addEventListener("click", () => { returningTo = undefined; }, true);
}

/** Whether Back to the entry that is open now returns to where it was scrolled. */
const restoreScroll = (mode: ScrollRestoration) => { window.history.scrollRestoration = mode; };

/** The link to the other language calls this, so the reservation goes on from the same step. */
export const keepStepForOtherLanguage = () => { changingLanguage = true; };
export const forgetReservationForTests = () => { kept = returningTo = undefined; changingLanguage = false; };

const packageOf = (product: PublicProduct | undefined, packageId: string) => product?.packages.find((item) => item.id === packageId);
/** The size that a link without one opens: the main one, or the largest that still fits a day. */
function firstPackage(product: PublicProduct) {
  const { main, smaller } = packageSizes(product);
  return [main, ...smaller].find((item) => item && canOrderVolume(product, item.volumeMl)) ?? main;
}
const hasRoom = (product: PublicProduct, volumeMl: number, date: string) => shopDays(product, volumeMl).some((day) => day.date === date && !day.reason);

/** The server takes no more buckets in one wish, as in one reservation. */
const MOST_WAITED = 100;

const productsOf = (setup: ReservationSetup, state: State | undefined) => state?.now?.load === setup.idempotencyKey ? state.now.products : setup.products;

/** The day that was refused stays in sight with the reason, also when the shop has taken it away since, or could not be asked. */
const withRefusedDay = (products: PublicProduct[], productId: string, date: string, why: LostReason, asked: boolean) => products.map((product): PublicProduct => {
  if (product.id !== productId) return product;
  const known = product.dates.find((day) => day.date === date);
  if (known && asked) return product;
  const refused = why === "full" ? { acceptsOrders: true, soldOut: true } : { acceptsOrders: false, soldOut: false };
  return { ...product, dates: [...product.dates.filter((day) => day !== known), { date, remainingMl: known?.remainingMl ?? 0, ...refused }] };
});

function start(setup: ReservationSetup): State {
  const { usualCity, idempotencyKey } = setup;
  // A link to the waiting list form of a day, such as the chat's "Tell me if Friday frees up" (#1200). Back goes to its days.
  const wish = setup.waitFor?.date || setup.waitFor?.newDays ? setup.waitFor : undefined;
  const initialProductId = wish?.productId || setup.initialProductId || setup.waitFor?.productId;
  const initialPackageId = wish ? wish.packageId : setup.initialProductId ? setup.initialPackageId : setup.waitFor?.packageId;
  const products = productsOf(setup, kept);
  const product = products.find((item) => item.id === initialProductId);
  const fresh: State = {
    step: product ? (wish ? "wait" : "day") : "berry", depth: 0,
    ...product && wish ? { wait: wish.date ? { date: wish.date } : { date: null, window: product.newDays?.window } } : {},
    productId: product?.id ?? "",
    packageId: product ? initialPackageId ?? firstPackage(product)?.id ?? "" : "",
    buckets: 1, lowered: false, date: "", changing: false, changed: false, method: "PICKUP",
    typed: { customerName: "", mobile: "", email: "", streetAddress: "", postalCode: "", city: usualCity, notes: "", marketingConsent: false },
    idempotencyKey,
    wrong: [],
  };
  if (!kept) return fresh;
  fresh.now = kept.now;
  const known = !kept.productId || packageOf(products.find((item) => item.id === kept!.productId), kept.packageId);
  // The step before is in the other language, so Back on the page must not go there.
  if (known && changingLanguage) return { ...kept, depth: 0 };
  if (known && returningTo?.reserveStep) return at(kept, returningTo);
  if (kept.sent) return { ...fresh, typed: forNext(kept.typed) };
  const chosen = packageOf(product, fresh.packageId);
  const date = product && chosen && hasRoom(product, chosen.volumeMl, kept.date) ? kept.date : "";
  // The same key, so a reservation that may have arrived is not made twice. One that did arrive is another reservation.
  return { ...fresh, typed: kept.typed, method: kept.method, idempotencyKey: kept.keyUsed ? idempotencyKey : kept.idempotencyKey, keyUsed: kept.keyUsed && kept.idempotencyKey === idempotencyKey, date };
}

/** The step that Back or Forward goes to, or the nearest one that has what it needs. */
function at(state: State, { reserveStep = "berry", reserveDepth = 0 }: Entry): State {
  // After sending there is nothing to change any more, and the reservation number must not get lost.
  if (state.sent) return state;
  // A reservation sent before this one leaves its last step in the history, and its number is gone. So does a wish.
  const wanted = reserveStep === "waiting" && state.waited?.date === null ? "berry" : reserveStep === "sent" || reserveStep === "waiting" ? "day" : reserveStep;
  const step = wanted !== "berry" && !state.productId ? "berry" : (wanted === "details" && !state.date) || (wanted === "wait" && !state.wait) ? "day" : wanted;
  return { ...state, step, depth: reserveDepth, changing: false, changed: false, refusal: undefined, waitProblem: undefined };
}

/** Who somebody is stays for their next reservation. The message and the permission belong to the last one. */
const forNext = (typed: Typed): Typed => ({ ...typed, notes: "", marketingConsent: false });

/**
 * The reservation of every new look, in steps: berry and size, day, details, sent (#1141). A look draws the steps and
 * the fields. Each step is one in the browser's history. The prices, days and litres are those of the server.
 * `pageRef` is around all steps: the heading, the first wrong field or `[data-refusal]` in it gets the focus.
 */
export function useReservationSteps(setup: ReservationSetup, pageRef: RefObject<HTMLElement | null>) {
  const { locale, country } = setup;
  const t = reservationWords[locale];
  const [state, setState] = useState(() => start(setup));
  const update = (patch: Partial<State>) => setState((current) => ({ ...current, ...patch }));
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  /** Where the page goes after the next change on the screen. */
  const goTo = useRef<"heading" | "wrong field" | "refusal" | null>(null);

  const products = productsOf(setup, state);
  const { depth, productId, packageId, date, buckets, typed } = state;
  // A change or a refusal can take the day or the berry away, and the browser goes back a moment later.
  const step = state.step === "sent" ? "sent" : !productId ? "berry" : (state.step === "details" && !date) || (state.step === "wait" && !state.wait) || (state.step === "waiting" && !state.waited) ? "day" : state.step;
  const product = products.find((item) => item.id === productId);
  const forNewDays = state.wait?.date === null;
  const chosen = packageOf(product, packageId);
  const several = !!chosen && canTakeSeveral(chosen);
  const quantity = several ? buckets : 1;
  const volumeMl = (chosen?.volumeMl ?? 0) * quantity;
  const days = product ? shopDays(product, volumeMl) : [];
  /** The full day whose offer is open, while it can still be waited for with the berry, size and number chosen now. */
  const offer = setup.waitingList && state.offer && days.some((day) => day.date === state.offer && day.canWait) ? state.offer : undefined;

  useEffect(() => { kept = state; }, [state]);

  useEffect(() => {
    changingLanguage = false;
    const address = window.location.pathname;
    const onBack = (event: PopStateEvent) => {
      // The page in the other language opens by itself, and needs to know where it is.
      if (!event.state?.reserveStep || window.location.pathname !== address) return;
      goTo.current = "heading";
      setState((current) => at(current, event.state));
    };
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, []);

  useEffect(() => {
    // With the berry, so the step is the same after loading the page again, and for whoever gets the link.
    const address = step === "berry" || !productId ? undefined : `?product=${encodeURIComponent(productId)}&package=${encodeURIComponent(packageId)}${step === "wait" && forNewDays ? "&wait=new" : ""}`;
    // Later, because Next.js adds what it needs to each entry only after the first effects. Without that, Back loads the page again.
    const timer = window.setTimeout(() => {
      window.history.replaceState({ reserveStep: step, reserveDepth: depth } satisfies Entry, "", address);
      // `open` turned it off. On again, so somebody who looks at another page and comes back keeps the place.
      restoreScroll("auto");
    }, 0);
    return () => window.clearTimeout(timer);
  }, [step, depth, productId, packageId, forNewDays]);

  useEffect(() => {
    const target = goTo.current;
    goTo.current = null;
    if (target === "heading") {
      window.scrollTo({ top: 0, behavior: "instant" });
      pageRef.current?.querySelector("h1")?.focus({ preventScroll: true });
    } else if (target) {
      const element = pageRef.current?.querySelector<HTMLElement>(target === "refusal" ? "[data-refusal]" : '[aria-invalid="true"]');
      element?.scrollIntoView({ block: "center", behavior: "instant" });
      element?.focus({ preventScroll: true });
    }
  }, [state, pageRef]);

  /** The steps a person goes forward to, each with its entry in the history. */
  function open(next: Exclude<ReservationStep, "sent" | "waiting">, patch: Partial<State> = {}) {
    // Back to this step starts at its top, with the message: else the browser scrolls down to where it was left (#1371).
    restoreScroll("manual");
    window.history.pushState({ reserveStep: next, reserveDepth: depth + 1 } satisfies Entry, "");
    goTo.current = "heading";
    update({ changing: false, changed: false, ...patch, step: next, depth: depth + 1 });
  }

  function goBack() {
    if (depth > 0) return window.history.back();
    goTo.current = "heading";
    update({ step: "day", refusal: undefined, waitProblem: undefined });
  }

  function choose(nextProductId: string, nextPackageId: string) {
    const next = products.find((item) => item.id === nextProductId);
    const size = packageOf(next, nextPackageId);
    if (!next || !size) return;
    const count = canTakeSeveral(size) && several ? Math.max(1, Math.min(buckets, mostBuckets(next))) : 1;
    const keepsDay = !date || hasRoom(next, size.volumeMl * count, date);
    const patch: Partial<State> = { productId: next.id, packageId: size.id, buckets: count, lowered: canTakeSeveral(size) && quantity > count, date: keepsDay ? date : "", lost: keepsDay ? undefined : { date, why: "berry" }, changing: false, changed: step !== "berry", refusal: undefined, was: undefined, roomAgain: next.id === productId ? state.roomAgain : undefined };
    if (step === "berry") return open("day", patch);
    update(patch);
    if (keepsDay) return;
    goTo.current = "heading";
    if (step === "details") goBack();
  }

  function setBuckets(wanted: number) {
    if (!product || !chosen) return;
    const count = Math.max(1, Math.min(wanted, mostBuckets(product)));
    const keepsDay = !date || hasRoom(product, chosen.volumeMl * count, date);
    const lostByChange = state.lost?.why === "berry" || state.lost?.why === "number";
    // What the shop said about a day stays true with another number.
    update({ buckets: count, lowered: wanted > count, date: keepsDay ? date : "", lost: !keepsDay ? { date, why: "number" } : lostByChange ? undefined : state.lost });
  }

  function type(field: keyof Typed, value: string | boolean) {
    setState((current) => ({ ...current, typed: { ...current.typed, [field]: value }, wrong: current.wrong.filter((item) => item !== field) }));
  }

  const checked = () => validateReservationFields({ ...typed, productId: state.productId, packageId: state.packageId, fulfillmentDate: date, fulfillmentMethod: state.method }, locale, country);
  const fieldErrors: Partial<Record<ReservationField, string>> = {};
  if (state.wrong.length > 0) {
    const found = { ...localizeServerFieldErrors(state.serverErrors, locale, country), ...checked() };
    const own: Partial<Record<ReservationField, string | false>> = {
      customerName: !typed.customerName.trim() && t.enterName, mobile: !typed.mobile.trim() && t.enterMobile, streetAddress: !typed.streetAddress.trim() && t.enterThis, email: t.checkEmail,
    };
    for (const field of state.wrong) fieldErrors[field] = own[field] || found[field] || t.enterThis;
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy.current || !product || !chosen || !date || state.keyUsed) return;
    const wrong = Object.keys(checked()) as ReservationField[];
    if (wrong.length > 0) {
      goTo.current = "wrong field";
      return update({ wrong, serverErrors: undefined, refusal: undefined });
    }
    busy.current = true;
    setSending(true);
    const delivery = state.method === "DELIVERY";
    // With its code, so it stays the same number when the shop has moved since this page was opened.
    const mobile = readPhone(typed.mobile, country).saved ?? typed.mobile;
    const answer = await sendReservation({
      locale, productId: product.id, packageId: chosen.id, quantity, fulfillmentDate: date, fulfillmentMethod: state.method,
      customerName: typed.customerName, mobile, email: typed.email, notes: typed.notes, marketingConsent: typed.marketingConsent, idempotencyKey: state.idempotencyKey,
      shownSubtotalCents: chosen.priceCents * quantity, shownVolumeMl: volumeMl,
      ...(delivery ? { streetAddress: typed.streetAddress, postalCode: typed.postalCode, city: typed.city } : {}),
    });
    const why = answer.receipt ? undefined : LOST_BY_REFUSAL[answer.code ?? ""];
    const otherSize = !answer.receipt && isChangedSize(answer.code);
    const loaded = (why || otherSize) ? await loadProductsNow(locale) : undefined;
    busy.current = false;
    setSending(false);
    if (why) return askAgain(why, loaded);
    if (otherSize && loaded) return showChangedSize(loaded, chosen);
    if (answer.receipt) {
      goTo.current = "heading";
      // The litres of the saved order: a repeated key answers with one from before a change (#1366).
      return update({ step: "sent", refusal: undefined, was: undefined, wrong: [], sent: { receipt: answer.receipt, productId: product.id, quantity, packageMl: answer.receipt.volumeMl / quantity, mobile } });
    }
    // Only those that the customer can correct on this step.
    const fields = (Object.keys(localizeServerFieldErrors(answer.fieldErrors, locale, country)) as ReservationField[]).filter((field) => field in typed);
    goTo.current = fields.length > 0 ? "wrong field" : "refusal";
    update({ wrong: fields, serverErrors: answer.fieldErrors, refusal: fields.length > 0 ? undefined : { code: answer.code }, was: undefined, keyUsed: answer.code === "IDEMPOTENCY_CONFLICT" });
  }

  /** The size has another price or other litres now: shows them, and the customer sends again. A day without room for it is asked again at once. */
  function showChangedSize(loaded: PublicProduct[], before: PublicProduct["packages"][number]) {
    const next = loaded.find((item) => item.id === productId);
    const size = packageOf(next, packageId);
    if (!next || !size) return askAgain("gone", loaded);
    const count = canTakeSeveral(size) ? quantity : 1;
    if (!hasRoom(next, size.volumeMl * count, date)) {
      const reason = shopDays(next, size.volumeMl * count).find((day) => day.date === date)?.reason;
      return askAgain(reason === "few" ? "berry" : reason === "full" ? "full" : "closed", loaded);
    }
    goTo.current = "refusal";
    update({ now: { load: setup.idempotencyKey, products: loaded }, buckets: count, was: { packageId, volumeMl: before.volumeMl, priceCents: before.priceCents, quantity }, wrong: [], refusal: undefined });
  }

  /** Opens the form of the waiting list for the full day whose offer is open. */
  function openWait() {
    if (!offer) return;
    open("wait", { wait: { date: offer }, was: undefined, waitProblem: undefined, wrong: [], serverErrors: undefined });
  }

  /** Opens the form of the waiting list for any new day, for the main size of a berry with no free day (#1209). */
  function openNewDays(berry: PublicProduct) {
    const { main } = packageSizes(berry);
    const wanted = newDaysOffer(berry);
    if (!main || !wanted) return;
    open("wait", { productId: berry.id, packageId: main.id, buckets: 1, lowered: false, date: "", lost: undefined, offer: undefined, roomAgain: undefined, wait: { date: null, window: wanted.window }, was: undefined, waitProblem: undefined, refusal: undefined, wrong: [], serverErrors: undefined });
  }

  /** The number of buckets on the form, when the day step could not ask it because no day takes even one. */
  const setWaitBuckets = (wanted: number) => update({ buckets: Math.max(1, Math.min(MOST_WAITED, wanted)), lowered: false });

  async function sendWait(event: FormEvent) {
    event.preventDefault();
    const wish = state.wait;
    if (busy.current || !product || !chosen || !wish) return;
    const found = checked();
    const wrong = (["customerName", "mobile"] as const).filter((field) => found[field]);
    if (wrong.length > 0) {
      goTo.current = "wrong field";
      return update({ wrong, serverErrors: undefined, waitProblem: undefined });
    }
    busy.current = true;
    setSending(true);
    const mobile = readPhone(typed.mobile, country).saved ?? typed.mobile;
    const wishNow = { productId: product.id, packageId: chosen.id, quantity, fulfillmentDate: wish.date, ...wish.date === null ? { waitWindow: wish.window } : {}, name: typed.customerName.trim(), phone: mobile, language: locale, shownVolumeMl: volumeMl };
    const sent = JSON.stringify(wishNow);
    // Only the same wish again keeps the key: a corrected number under an old key would be answered with the old place.
    const key = wish.sent === sent && wish.key ? wish.key : crypto.randomUUID();
    update({ wait: { ...wish, key, sent } });
    const answer = await sendWaitingWish({ ...wishNow, idempotencyKey: key });
    const why = answer.ok ? undefined : answer.code === "DATE_CLOSED" ? "closed" as const : answer.code === "SAME_DAY_CUTOFF" ? "today" as const : undefined;
    const otherSize = !answer.ok && isChangedSize(answer.code);
    const loaded = (why || otherSize || answer.code === "DAY_HAS_ROOM") ? await loadProductsNow(locale) : undefined;
    busy.current = false;
    setSending(false);
    if (answer.ok) {
      goTo.current = "heading";
      // The next wish from this form is another one, even when it says the same.
      return update({ step: "waiting", wait: { date: wish.date, window: wish.window }, was: undefined, wrong: [], waitProblem: undefined, offer: undefined, waited: { productId: product.id, quantity, packageMl: chosen.volumeMl, date: wish.date, mobile } });
    }
    // The size has other litres now: the form says so and shows them, and the customer sends again (#1369).
    const size = otherSize ? packageOf(loaded?.find((item) => item.id === product.id), chosen.id) : undefined;
    if (loaded && size) {
      goTo.current = "refusal";
      return update({ now: { load: setup.idempotencyKey, products: loaded }, buckets: canTakeSeveral(size) ? quantity : 1, was: { packageId: chosen.id, volumeMl: chosen.volumeMl, priceCents: chosen.priceCents, quantity }, wrong: [], waitProblem: undefined });
    }
    if (wish.date === null) {
      if (answer.code === "DAY_HAS_ROOM" && loaded && showFreeDays(loaded)) return;
    } else {
      if (why) return askAgain(why, loaded, wish.date);
      if (answer.code === "DAY_HAS_ROOM") return reserveAtOnce(wish.date, loaded);
    }
    // The server names the phone `phone`, or `mobile` when it read the number, and the name `name`.
    const serverErrors = Object.fromEntries(Object.entries(answer.fieldErrors ?? {}).map(([field, code]) => [field === "phone" ? "mobile" : field === "name" ? "customerName" : field, code]));
    const fields = (Object.keys(localizeServerFieldErrors(serverErrors, locale, country)) as ReservationField[]).filter((field) => field === "customerName" || field === "mobile");
    goTo.current = fields.length > 0 ? "wrong field" : "refusal";
    const problem: WaitProblem = !answer.code ? "no answer" : answer.code === "TOO_MANY_REQUESTS" ? "busy" : answer.code === "SHOP_PAUSED" ? "paused" : answer.code === "NOT_AVAILABLE" || why ? "closed" : "other";
    // Another harvest than the one on the page is never taken instead: going back shows what is offered now (#1209).
    update({ wrong: fields, serverErrors, waitProblem: fields.length > 0 ? undefined : problem, ...loaded ? { now: { load: setup.idempotencyKey, products: loaded } } : {} });
  }

  /** The berry has free days now: its days, with the sizes open when the one asked for still fits none. Everything typed is kept. */
  function showFreeDays(loaded: PublicProduct[]) {
    const next = loaded.find((item) => item.id === productId);
    if (!next || !canOrderProduct(next)) return false;
    const same = packageOf(next, packageId);
    const fits = !!same && canOrderVolume(next, same.volumeMl);
    const size = fits ? same : firstPackage(next);
    if (!size) return false;
    const count = fits && several ? Math.max(1, Math.min(buckets, mostBuckets(next))) : 1;
    // Somebody can have gone to another step or page while it was being sent.
    const here = !!pageRef.current && kept?.step === "wait";
    goTo.current = "heading";
    update({
      now: { load: setup.idempotencyKey, products: loaded }, packageId: size.id, buckets: count, lowered: fits && count < quantity, date: "", lost: undefined,
      changing: !fits, changed: false, roomAgain: null, wrong: [], waitProblem: undefined, wait: undefined, ...here ? { step: "day" } : {},
    });
    return true;
  }

  /** The day had room again when the wish was sent: back to the days with it chosen, and everything typed kept. */
  function reserveAtOnce(day: string, loaded: PublicProduct[] | undefined) {
    const current = loaded ?? products;
    const next = current.find((item) => item.id === productId);
    const fits = !!next && !!chosen && hasRoom(next, chosen.volumeMl * quantity, day);
    const here = !!pageRef.current && kept?.step === "wait";
    update({ now: { load: setup.idempotencyKey, products: current }, date: fits ? day : "", roomAgain: day, offer: undefined, wrong: [], waitProblem: undefined, lost: undefined });
    goTo.current = "heading";
    if (here) goBack();
  }

  /** The shop refused the day or the berry: asks only for that again, with the days as they are now. `loaded` is missing when they could not be read. */
  function askAgain(why: LostReason, loaded: PublicProduct[] | undefined, refusedDay = date) {
    const current = withRefusedDay(loaded ?? products, productId, refusedDay, why, !!loaded).filter((item) => why !== "gone" || loaded || item.id !== productId);
    const next = current.find((item) => item.id === productId);
    const size = packageOf(next, packageId);
    const more = !!size && canTakeSeveral(size);
    const count = next && more ? Math.max(1, Math.min(quantity, mostBuckets(next))) : 1;
    const otherSize = size && chosen && (size.priceCents !== chosen.priceCents || size.volumeMl !== chosen.volumeMl);
    // Somebody can have gone to another step or page while it was being sent.
    const here = !!pageRef.current && (kept?.step === "details" || kept?.step === "wait");
    update({
      now: { load: setup.idempotencyKey, products: current },
      ...size ? { buckets: count, lowered: more && count < quantity } : { productId: "", packageId: "", buckets: 1, lowered: false },
      date: "", lost: { date: refusedDay, why: size ? why : "gone" }, was: otherSize ? { packageId, volumeMl: chosen.volumeMl, priceCents: chosen.priceCents, quantity } : undefined, changing: false, changed: false, wrong: [], refusal: undefined, offer: undefined, waitProblem: undefined,
    });
    goTo.current = "heading";
    if (here) goBack();
  }

  return {
    ...state,
    step, products,
    /** Every step counts from 1; the last one is not a step. The waiting list belongs to the day. */
    stepNumber: step === "berry" ? 1 : step === "day" || step === "wait" ? 2 : 3,
    product, chosen, several, quantity, volumeMl,
    totalCents: (chosen?.priceCents ?? 0) * quantity,
    /** What the shop changed about the chosen size since the page showed it, in words. */
    changedSize: state.was && chosen && state.was.packageId === chosen.id ? changedSizeText(state.was, { ...chosen, quantity }, locale) : undefined,
    most: product ? mostBuckets(product) : 0,
    days, offer,
    /** The chosen size fits no day. */
    noDays: !!product && !canOrderVolume(product, chosen?.volumeMl ?? 0),
    /** Whether the chosen day would stay with another berry or size. */
    keepsDay: (other: PublicProduct, volume: number) => !date || hasRoom(other, volume, date),
    /** Off on the first step of the page: a look links to the front page there. */
    canGoBack: step === "details" || (step === "wait" && !forNewDays) || ((step === "day" || step === "wait") && depth > 0), goBack,
    choose, setBuckets,
    setChanging: (changing: boolean) => update({ changing, changed: false }),
    setDate: (next: string) => update({ date: next, lost: undefined, was: undefined, refusal: undefined, offer: undefined, roomAgain: undefined }),
    /** "Waiting list" is on in Settings, so a full day offers it (#1196). */
    waitingList: !!setup.waitingList,
    /** Opens the offer of a full day that can be waited for, under the days. The chosen day stays. */
    offerWait: (day: string | undefined) => update({ offer: day, roomAgain: undefined }),
    openWait, openNewDays, sendWait, setWaitBuckets,
    /** The form asks the number of buckets itself: the size takes several, and the day step could not ask because no day takes one. */
    asksBuckets: several && !!product && mostBuckets(product) === 0,
    mostWaited: MOST_WAITED,
    setMethod: (method: State["method"]) => update({ method }),
    openDetails: () => { if (date) open("details"); },
    type, fieldErrors, send, sending,
    /**
     * Why it was not sent. `received`: the shop may have it already, and `paused`: both need a call or a message, and
     * another try would be wrong. `no answer`: sending again is safe.
     */
    problem: state.keyUsed ? "received" as const : !state.refusal ? undefined : state.refusal.code === "SHOP_PAUSED" ? "paused" as const : state.refusal.code ? "other" as const : "no answer" as const,
  };
}

export type ReservationSteps = ReturnType<typeof useReservationSteps>;
