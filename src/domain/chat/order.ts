import type { PaymentMethod } from "../payment-methods";
import type { PhoneCountry } from "../phone-number";
import { availabilityStatus, canTakeSeveral, MOST_IN_ONE, orderableDays, packageSizes, shopDays, type HomeProduct } from "../storefront-offer";
import type { ChatFacts } from "./answer";
import type { OrderFacts } from "./order-words";

/**
 * A simple order in the chat (#1210). The draft lives in the browser and holds no name, phone number or address. The server
 * checks it again at every step, by the rules of the reservation page, and saves and holds nothing: only
 * `submitOrder` makes an order.
 */
export type OrderDraft = {
  productId?: string;
  /** All litres together. */
  volumeMl?: number;
  date?: string;
  method?: "PICKUP" | "DELIVERY";
  /** The day the customer wanted that has no room. */
  missedDate?: string;
};

/** What did not fit, or what to say before the step. The look words it. */
export type OrderNote =
  | { kind: "two-berries" }
  | { kind: "berry-gone" }
  | { kind: "sizes"; volumesMl: number[]; /** The size that a customer can take many of. */ severalMl?: number }
  | { kind: "too-much"; volumeMl: number }
  /** `again`: the customer asked for the same day once more. */
  | { kind: "day"; date: string; remainingMl: number; reason: "full" | "few" | "closed"; again: boolean }
  | { kind: "press-button" }
  | { kind: "continue" };

/** One step. `details` comes when only the name and phone number are missing: the browser asks for them and shows the summary. */
export type OrderTurn = {
  draft: OrderDraft;
  notes: OrderNote[];
  /** The berry's name and, once the litres are known, what `submitOrder` needs, with the price now. */
  berry?: { name: string; size?: { packageId: string; packageMl: number; quantity: number; priceCents: number } };
} & (
  | { step: "berry"; berries: { productId: string; name: string }[] }
  | { step: "amount"; amounts: { volumeMl: number; priceCents: number }[] }
  /** The first free days. `more`: the reservation page has others. `wait`: the missed day has a waiting list. */
  | { step: "day"; days: { date: string; remainingMl: number }[]; more: boolean; wait?: { productId: string; packageId: string; date: string } }
  | { step: "method"; pickup: ChatFacts["pickup"] }
  | { step: "details"; pickup: ChatFacts["pickup"]; paymentMethods: PaymentMethod[]; country: PhoneCountry; usualCity: string }
);

/** The most litres that a draft can hold. */
export const MAX_DRAFT_ML = 10_000_000;
const MOST_DAYS = 7;
/** Beside the sizes of the berry, for whoever wants more than one bucket. Others can be typed. */
const SEVERAL = [2, 3];

/** The size and number that make these litres: one of a size, or several 10 litre buckets. */
export function sizeFor(product: HomeProduct, volumeMl: number) {
  const one = product.packages.find((item) => item.volumeMl === volumeMl);
  const bucket = product.packages.find(canTakeSeveral);
  const quantity = one ? 1 : bucket && volumeMl % bucket.volumeMl === 0 ? volumeMl / bucket.volumeMl : 0;
  const item = one ?? bucket;
  return item && quantity >= 1 && quantity <= MOST_IN_ONE ? { packageId: item.id, packageMl: item.volumeMl, quantity, priceCents: item.priceCents * quantity } : undefined;
}

/** The berries a customer can reserve now. None while the shop is paused or the season is over. */
export const berriesToOrder = ({ products, today, paused, seasonOver }: Pick<ChatFacts, "products" | "today" | "paused" | "seasonOver">) =>
  paused || seasonOver ? [] : products.filter((product) => product.reservable && availabilityStatus(product, today, false).status === "available");

const NOTHING_READ: OrderFacts = { productIds: [], amountUnclear: false, dayUnclear: false };

/**
 * Puts what the sentence told into the draft, checks everything, and says what to ask next. A fact that does not fit is
 * taken out and explained. Undefined when no berry can be reserved.
 */
export function orderTurn(before: OrderDraft, facts: ChatFacts, read = NOTHING_READ, first: OrderNote[] = []): OrderTurn | undefined {
  const open = berriesToOrder(facts);
  if (!open.length) return undefined;
  const notes = [...first];
  const twoBerries = read.productIds.length > 1;
  const productId = twoBerries ? undefined : read.productIds[0] ?? before.productId;
  const product = open.find(({ id }) => id === productId);
  const { method = before.method } = read;
  let volumeMl = read.amountUnclear ? undefined : read.amountMl ?? before.volumeMl;
  let date = read.dayUnclear ? undefined : read.day ?? before.date;
  let { missedDate } = before;
  const draft = (): OrderDraft => ({ ...(product && { productId: product.id }), ...(volumeMl !== undefined && { volumeMl }), ...(date && { date }), ...(method && { method }), ...(missedDate && { missedDate }) });

  if (!product) {
    // Without a berry there are no sizes to check, but the draft must be one that the next step takes.
    if (volumeMl !== undefined && (volumeMl < 1 || volumeMl > MAX_DRAFT_ML)) volumeMl = undefined;
    if (twoBerries) notes.push({ kind: "two-berries" });
    else if (productId) notes.push({ kind: "berry-gone" });
    const named = twoBerries ? open.filter(({ id }) => read.productIds.includes(id)) : [];
    return { draft: draft(), notes, step: "berry", berries: (named.length ? named : open).map(({ id, name }) => ({ productId: id, name })) };
  }

  let size = volumeMl === undefined ? undefined : sizeFor(product, volumeMl);
  if (volumeMl !== undefined && !size) {
    notes.push({ kind: "sizes", volumesMl: product.packages.map((item) => item.volumeMl).sort((a, b) => a - b), severalMl: product.packages.find(canTakeSeveral)?.volumeMl });
    volumeMl = undefined;
  } else if (volumeMl !== undefined && !orderableDays(product, volumeMl).length) {
    notes.push({ kind: "too-much", volumeMl });
    volumeMl = size = undefined;
  }

  // Before the litres are known, a day is kept while the smallest size fits.
  const least = volumeMl ?? Math.min(...product.packages.map((item) => item.volumeMl));
  const days = shopDays(product, least);
  if (date) {
    const day = days.find((item) => item.date === date);
    if (day && !day.reason) missedDate = undefined;
    else {
      notes.push({ kind: "day", date, remainingMl: day?.remainingMl ?? 0, reason: day?.reason ?? "closed", again: missedDate === date });
      missedDate = date;
      date = undefined;
    }
  }

  const berry = { name: product.name, ...(size && { size }) };
  if (volumeMl === undefined) {
    const bucket = product.packages.find(canTakeSeveral);
    const volumes = new Set([...product.packages.map((item) => item.volumeMl), ...(bucket ? SEVERAL.map((count) => count * bucket.volumeMl) : [])]);
    const amounts = [...volumes].sort((a, b) => a - b).filter((volume) => date ? days.some((day) => day.date === date && day.remainingMl >= volume) : orderableDays(product, volume).length > 0)
      .map((volume) => ({ volumeMl: volume, priceCents: sizeFor(product, volume)!.priceCents }));
    return { draft: draft(), notes, berry, step: "amount", amounts };
  }
  if (!date) {
    const free = days.filter((day) => !day.reason);
    const missed = days.find((day) => day.date === missedDate);
    // The waiting list takes one size; several buckets are chosen in its form.
    const packageId = size?.packageId ?? packageSizes(product).main?.id;
    return {
      draft: draft(), notes, berry, step: "day", days: free.slice(0, MOST_DAYS).map(({ date: day, remainingMl }) => ({ date: day, remainingMl })), more: free.length > MOST_DAYS,
      ...(facts.waitingList && missed?.canWait && packageId && { wait: { productId: product.id, packageId, date: missed.date } }),
    };
  }
  return method ? { draft: draft(), notes, berry, step: "details", pickup: facts.pickup, paymentMethods: facts.paymentMethods, country: facts.country, usualCity: facts.usualCity } : { draft: draft(), notes, berry, step: "method", pickup: facts.pickup };
}
