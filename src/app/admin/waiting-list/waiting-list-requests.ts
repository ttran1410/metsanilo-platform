import type { PlaceConversation } from "@/domain/inbox/views";
import type { WaitingPlace, waitingDays } from "@/domain/waiting-list";
import type { WAITING_LIST_ASKED_VIA, WAITING_LIST_STAFF_SOURCES, WaitingLinkAction, WaitingListAction } from "@/domain/waiting-list-values";
import { addCalendarDays } from "@/lib/calendar-date";
import { orderLitres } from "../orders/list/order-presentation";
import { AdminRequestError, adminRequest } from "../shared/admin-response";

/** A place as the list shows it. The saved customer comes only with `customers.read`, the conversation only with `inbox.read` (#1207). */
export type Place = WaitingPlace & { savedCustomerId?: string | null; /** Left out for somebody who may not read orders. */ alsoOrdered?: Array<{ orderId: string; fulfillmentDate: string; volumeMl: number }>; conversation?: { linked: PlaceConversation | null; suggested: PlaceConversation | null } };
export type AskedVia = (typeof WAITING_LIST_ASKED_VIA)[number];

export const placePath = (id: string) => `/api/admin/waiting-list/${encodeURIComponent(id)}`;
/** `keepalive`: pressing Text message sends the browser to the background while the question is saved. */
const send = <Answer>(path: string, method: string, body: unknown) => adminRequest<Answer>(path, { method, keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const changePlace = (place: Pick<Place, "id" | "version">, action: WaitingListAction, extra: { via?: AskedVia; otherDay?: boolean } = {}) =>
  send<Place>(placePath(place.id), "PATCH", { action, expectedVersion: place.version, ...extra });
/** Whether the conversation is the same person's (#1207). The answer has the version that Undo needs. */
export const changeLink = (place: Pick<Place, "id" | "version">, action: WaitingLinkAction, conversationId?: string) =>
  send<Place>(placePath(place.id), "PATCH", { action, expectedVersion: place.version, ...(conversationId && { conversationId }) });
/** The message and "asked" are saved together or not at all. The same key again sends nothing twice. */
export const askInChat = (conversationId: string, { place, otherDay, ...reply }: { place: Pick<Place, "id" | "version">; otherDay: boolean; body: string; idempotencyKey: string; lastSeenMessageId: string }) =>
  send<unknown>(`/api/admin/inbox/conversations/${encodeURIComponent(conversationId)}/messages`, "POST", { ...reply, waitingEntry: { id: place.id, expectedVersion: place.version, otherDay } });
export const deletePlace = (place: Pick<Place, "id" | "version">, reason: string) => send<{ deleted: true }>(placePath(place.id), "DELETE", { expectedVersion: place.version, reason });
export const loadOtherDays = (id: string) => adminRequest<{ days: Array<{ date: string; freeMl: number }> }>(`${placePath(id)}/other-days`, { cache: "no-store" });
export type NewPlace = { productId: string; packageId: string; quantity: number; fulfillmentDate: string; name: string; phone: string; language: "fi" | "en"; source: (typeof WAITING_LIST_STAFF_SOURCES)[number]; idempotencyKey: string };
/** From a conversation it is linked at once, and came in on the website. */
export const addPlace = ({ source, ...place }: NewPlace, conversationId?: string) => send<Place>("/api/admin/waiting-list", "POST", { ...place, ...(conversationId ? { conversationId } : { source }) });

/** Who waits for a berry on a day, and how many of them can get it now. */
export type WaitingDays = Awaited<ReturnType<typeof waitingDays>>;
export type WaitingDay = WaitingDays["days"][number];
export const waitingDaysPath = (from: string, to: string, productId?: string) => `/api/admin/waiting-list/days?${new URLSearchParams({ from, to, ...(productId && { productId }) })}`;
export const waitingHref = ({ productId, toContact }: { productId?: string; toContact: number }) => `/admin/waiting-list?${new URLSearchParams({ view: toContact ? "to_contact" : "waiting", ...(productId && { productId }) })}`;
/** "1 person, 20 L" */
export const waitingPeople = ({ people, wantedMl }: Pick<WaitingDay, "people" | "wantedMl">) => `${people === 1 ? "1 person" : `${people} people`}, ${orderLitres(wantedMl)}`;

const canGetThem = (people: number) => `${people === 1 ? "1 person who waits" : `${people} people who wait`} can get them`;

/**
 * Said after litres came free on a day: "1 person who waits can get them", with the way to them.
 * Null when nobody can, and when the answer does not come, because the change itself was saved.
 */
export async function whoCanGetThem(productId: string, date: string) {
  try {
    const [day] = (await adminRequest<{ days: WaitingDay[] }>(waitingDaysPath(date, date, productId), { cache: "no-store" })).days;
    if (!day?.toContact) return null;
    return { text: canGetThem(day.toContact), next: { label: "See who", href: waitingHref(day) } };
  } catch {
    return null;
  }
}

export const inLineText = (people: number) => people === 1 ? "1 person is waiting" : `${people} people are waiting`;
/** `days` allows this many in one request. */
const MOST_DAYS = 62;
/**
 * Said once after a plan (#1209): how many wait for these berries in all, also when no day fits them yet, and apart from
 * that how many can get the planned litres. Null when nobody waits or the answer does not come.
 */
export async function whoWaits(productIds: string[], from: string, to: string) {
  try {
    const last = addCalendarDays(from, MOST_DAYS);
    const only = productIds.length === 1 ? productIds[0] : undefined;
    const { days, waiting } = await adminRequest<WaitingDays>(waitingDaysPath(from, to < last ? to : last, only), { cache: "no-store" });
    const people = waiting.reduce((sum, berry) => productIds.includes(berry.productId) ? sum + berry.people : sum, 0);
    const toContact = days.reduce((sum, day) => productIds.includes(day.productId) ? sum + day.toContact : sum, 0);
    if (!people) return null;
    const text = [people > toContact && inLineText(people), toContact > 0 && canGetThem(toContact)].filter(Boolean).join(". ");
    return { text, next: { label: "See who", href: waitingHref({ productId: only, toContact }) } };
  } catch {
    return null;
  }
}

export type PlaceFailure = { title: string; text: string; code?: string; fields?: Record<string, string> };
/** `title` says what did not happen, such as "Not saved.". */
export function placeFailure(error: unknown, title: string): PlaceFailure {
  if (!(error instanceof AdminRequestError) || error.status >= 500 || !error.code) return { title: "We could not reach the shop.", text: "It is not known if the change was saved. Check before you try again." };
  const text = {
    STALE_VERSION: "Somebody else changed this place in line. Look at it again.",
    NOT_FOUND: "This place in line or the conversation was deleted.",
    CONTACT_BLOCKED: "This person is blocked in the inbox.",
    CHAT_OFF: "Customers cannot write in the chat now. Your text is still here, so send it as a text message.",
    CHANNEL_NOT_AVAILABLE: "The chat no longer opens for this person. Your text is still here, so send it as a text message.",
    NOTHING_TO_UNDO: "Something changed since, so it stays as it is now.",
    INVALID_TRANSITION: "Somebody else changed this place in line. Look at it again.",
    DAY_HAS_ROOM: "This day has enough litres now. Make the order instead.",
    DATE_CLOSED: "This day does not take orders.",
    SAME_DAY_CUTOFF: "Orders for today are closed.",
  }[error.code] ?? error.message;
  return { title, text, code: error.code, fields: error.fieldErrors };
}
