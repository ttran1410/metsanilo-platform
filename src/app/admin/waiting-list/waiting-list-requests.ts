import type { WaitingPlace } from "@/domain/waiting-list";
import type { WAITING_LIST_ASKED_VIA, WAITING_LIST_STAFF_SOURCES, WaitingListAction } from "@/domain/waiting-list-values";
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
