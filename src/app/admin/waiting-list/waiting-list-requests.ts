import type { WaitingPlace, waitingDays } from "@/domain/waiting-list";
import type { WAITING_LIST_ASKED_VIA, WAITING_LIST_STAFF_SOURCES, WaitingListAction } from "@/domain/waiting-list-values";
import { orderLitres } from "../orders/list/order-presentation";
import { AdminRequestError, adminRequest } from "../shared/admin-response";

/** A place as the list shows it. The saved customer comes only with `customers.read`. */
export type Place = WaitingPlace & { savedCustomerId?: string | null };
export type AskedVia = (typeof WAITING_LIST_ASKED_VIA)[number];

export const placePath = (id: string) => `/api/admin/waiting-list/${encodeURIComponent(id)}`;
/** `keepalive`: pressing Text message sends the browser to the background while the question is saved. */
const send = <Answer>(path: string, method: string, body: unknown) => adminRequest<Answer>(path, { method, keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const changePlace = (place: Pick<Place, "id" | "version">, action: WaitingListAction, extra: { via?: AskedVia; otherDay?: boolean } = {}) =>
  send<Place>(placePath(place.id), "PATCH", { action, expectedVersion: place.version, ...extra });
export const deletePlace = (place: Pick<Place, "id" | "version">, reason: string) => send<{ deleted: true }>(placePath(place.id), "DELETE", { expectedVersion: place.version, reason });
export const loadOtherDays = (id: string) => adminRequest<{ days: Array<{ date: string; freeMl: number }> }>(`${placePath(id)}/other-days`, { cache: "no-store" });
export type NewPlace = { productId: string; packageId: string; quantity: number; fulfillmentDate: string; name: string; phone: string; language: "fi" | "en"; source: (typeof WAITING_LIST_STAFF_SOURCES)[number]; idempotencyKey: string };
export const addPlace = (place: NewPlace) => send<Place>("/api/admin/waiting-list", "POST", place);

/** Who waits for a berry on a day, and how many of them can get it now. */
export type WaitingDay = Awaited<ReturnType<typeof waitingDays>>["days"][number];
export const waitingDaysPath = (from: string, to: string, productId?: string) => `/api/admin/waiting-list/days?${new URLSearchParams({ from, to, ...(productId && { productId }) })}`;
export const waitingHref = ({ productId, toContact }: Pick<WaitingDay, "productId" | "toContact">) => `/admin/waiting-list?${new URLSearchParams({ view: toContact ? "to_contact" : "waiting", productId })}`;
/** "1 person, 20 L" */
export const waitingPeople = ({ people, wantedMl }: Pick<WaitingDay, "people" | "wantedMl">) => `${people === 1 ? "1 person" : `${people} people`}, ${orderLitres(wantedMl)}`;

/**
 * Said after litres came free on a day: "1 person who waits can get them", with the way to them.
 * Null when nobody can, and when the answer does not come, because the change itself was saved.
 */
export async function whoCanGetThem(productId: string, date: string) {
  try {
    const [day] = (await adminRequest<{ days: WaitingDay[] }>(waitingDaysPath(date, date, productId), { cache: "no-store" })).days;
    if (!day?.toContact) return null;
    return { text: `${day.toContact === 1 ? "1 person who waits" : `${day.toContact} people who wait`} can get them`, next: { label: "See who", href: waitingHref(day) } };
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
    NOT_FOUND: "This place in line was deleted.",
    INVALID_TRANSITION: "Somebody else changed this place in line. Look at it again.",
    DAY_HAS_ROOM: "This day has enough litres now. Make the order instead.",
    DATE_CLOSED: "This day does not take orders.",
    SAME_DAY_CUTOFF: "Orders for today are closed.",
  }[error.code] ?? error.message;
  return { title, text, code: error.code, fields: error.fieldErrors };
}
