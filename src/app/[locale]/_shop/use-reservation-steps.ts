"use client";

import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import type { OrderReceipt } from "@/domain/orders";
import { readPhone } from "@/domain/phone-number";
import { canOrderVolume, canTakeSeveral, mostBuckets, packageSizes, type PublicProduct } from "./catalog";
import { shopDays } from "./days";
import { localizeServerFieldErrors, validateReservationFields, type ReservationField } from "./order-form-validation";
import { reservationWords } from "./reservation-words";
import { loadProductsNow, sendReservation } from "./send-reservation";
import type { ReservationSetup } from "./use-reservation";

export type ReservationStep = "berry" | "day" | "details" | "sent";
type Typed = { customerName: string; mobile: string; email: string; streetAddress: string; postalCode: string; city: string; notes: string; marketingConsent: boolean };
/** What was sent. The receipt has no quantity and no phone number. */
type Sent = { receipt: OrderReceipt; productId: string; quantity: number; packageMl: number; mobile: string };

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
  const { initialProductId, initialPackageId, usualCity, idempotencyKey } = setup;
  const products = productsOf(setup, kept);
  const product = products.find((item) => item.id === initialProductId);
  const fresh: State = {
    step: product ? "day" : "berry", depth: 0,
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
  // A reservation sent before this one leaves its last step in the history, and its number is gone.
  const wanted = reserveStep === "sent" ? "day" : reserveStep;
  const step = wanted !== "berry" && !state.productId ? "berry" : wanted === "details" && !state.date ? "day" : wanted;
  return { ...state, step, depth: reserveDepth, changing: false, changed: false, refusal: undefined };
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
  const step = state.step === "sent" ? "sent" : !productId ? "berry" : state.step === "details" && !date ? "day" : state.step;
  const product = products.find((item) => item.id === productId);
  const chosen = packageOf(product, packageId);
  const several = !!chosen && canTakeSeveral(chosen);
  const quantity = several ? buckets : 1;
  const volumeMl = (chosen?.volumeMl ?? 0) * quantity;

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
    const address = step === "berry" || !productId ? undefined : `?product=${encodeURIComponent(productId)}&package=${encodeURIComponent(packageId)}`;
    // Later, because Next.js adds what it needs to each entry only after the first effects. Without that, Back loads the page again.
    const timer = window.setTimeout(() => window.history.replaceState({ reserveStep: step, reserveDepth: depth } satisfies Entry, "", address), 0);
    return () => window.clearTimeout(timer);
  }, [step, depth, productId, packageId]);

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

  function open(next: ReservationStep, patch: Partial<State> = {}) {
    window.history.pushState({ reserveStep: next, reserveDepth: depth + 1 } satisfies Entry, "");
    goTo.current = "heading";
    update({ changing: false, changed: false, ...patch, step: next, depth: depth + 1 });
  }

  function goBack() {
    if (depth > 0) return window.history.back();
    goTo.current = "heading";
    update({ step: "day", refusal: undefined });
  }

  function choose(nextProductId: string, nextPackageId: string) {
    const next = products.find((item) => item.id === nextProductId);
    const size = packageOf(next, nextPackageId);
    if (!next || !size) return;
    const count = canTakeSeveral(size) && several ? Math.max(1, Math.min(buckets, mostBuckets(next))) : 1;
    const keepsDay = !date || hasRoom(next, size.volumeMl * count, date);
    const patch: Partial<State> = { productId: next.id, packageId: size.id, buckets: count, lowered: canTakeSeveral(size) && quantity > count, date: keepsDay ? date : "", lost: keepsDay ? undefined : { date, why: "berry" }, changing: false, changed: step !== "berry", refusal: undefined };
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
      ...(delivery ? { streetAddress: typed.streetAddress, postalCode: typed.postalCode, city: typed.city } : {}),
    });
    const why = answer.receipt ? undefined : LOST_BY_REFUSAL[answer.code ?? ""];
    const loaded = why && await loadProductsNow(locale);
    busy.current = false;
    setSending(false);
    if (why) return askAgain(why, loaded);
    if (answer.receipt) {
      goTo.current = "heading";
      return update({ step: "sent", refusal: undefined, wrong: [], sent: { receipt: answer.receipt, productId: product.id, quantity, packageMl: chosen.volumeMl, mobile } });
    }
    // Only those that the customer can correct on this step.
    const fields = (Object.keys(localizeServerFieldErrors(answer.fieldErrors, locale, country)) as ReservationField[]).filter((field) => field in typed);
    goTo.current = fields.length > 0 ? "wrong field" : "refusal";
    update({ wrong: fields, serverErrors: answer.fieldErrors, refusal: fields.length > 0 ? undefined : { code: answer.code }, keyUsed: answer.code === "IDEMPOTENCY_CONFLICT" });
  }

  /** The shop refused the day or the berry: asks only for that again, with the days as they are now. `loaded` is missing when they could not be read. */
  function askAgain(why: LostReason, loaded: PublicProduct[] | undefined) {
    const current = withRefusedDay(loaded ?? products, productId, date, why, !!loaded).filter((item) => why !== "gone" || loaded || item.id !== productId);
    const next = current.find((item) => item.id === productId);
    const size = packageOf(next, packageId);
    const count = next && size && several ? Math.max(1, Math.min(buckets, mostBuckets(next))) : 1;
    // Somebody can have gone to another step or page while it was being sent.
    const here = !!pageRef.current && kept?.step === "details";
    update({
      now: { load: setup.idempotencyKey, products: current },
      ...size ? { buckets: count, lowered: count < quantity } : { productId: "", packageId: "", buckets: 1, lowered: false },
      date: "", lost: { date, why: size ? why : "gone" }, changing: false, changed: false, wrong: [], refusal: undefined,
    });
    goTo.current = "heading";
    if (here) goBack();
  }

  return {
    ...state,
    step, products,
    /** Every step counts from 1; the last one is not a step. */
    stepNumber: step === "berry" ? 1 : step === "day" ? 2 : 3,
    product, chosen, several, quantity, volumeMl,
    totalCents: (chosen?.priceCents ?? 0) * quantity,
    most: product ? mostBuckets(product) : 0,
    days: product ? shopDays(product, volumeMl) : [],
    /** The chosen size fits no day. */
    noDays: !!product && !canOrderVolume(product, chosen?.volumeMl ?? 0),
    /** Whether the chosen day would stay with another berry or size. */
    keepsDay: (other: PublicProduct, volume: number) => !date || hasRoom(other, volume, date),
    /** Off on the first step of the page: a look links to the front page there. */
    canGoBack: step === "details" || (step === "day" && depth > 0), goBack,
    choose, setBuckets,
    setChanging: (changing: boolean) => update({ changing, changed: false }),
    setDate: (next: string) => update({ date: next, lost: undefined, refusal: undefined }),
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
