import type { getPickingTrip, listPickingTrips } from "@/domain/picking-trips";
import { groupText, type TripAnswer } from "@/domain/picking-trip-values";
import { formatEuros, formatStorefrontDate } from "@/lib/format";
import { adminRequest } from "../../shared/admin-response";

/** What the trips screen shows and sends (#1189). */

export type TripListItem = Awaited<ReturnType<typeof listPickingTrips>>["items"][number];
export type TripList = { items: TripListItem[]; today: string };
export type TripDetail = Awaited<ReturnType<typeof getPickingTrip>>;
export type TripPerson = TripDetail["people"][number];
export type TripAccess = { canManage: boolean; /** Write answers and record litres. */ canAnswer: boolean; /** Mark litres as paid at once. */ canPay: boolean };

export const TRIPS_PATH = "/admin/pickers/trips";
export const tripUrl = (id: string) => id ? `${TRIPS_PATH}?open=${encodeURIComponent(id)}` : TRIPS_PATH;
const apiPath = (path = "") => `/api/admin/picking-trips${path}`;

export function sendTripCommand<T = unknown>(path: string, method: "POST" | "PATCH" | "PUT", body: object) {
  return adminRequest<T>(apiPath(path), { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, "The trip could not be saved");
}
export const tripDetailPath = (id: string) => apiPath(`/${encodeURIComponent(id)}`);
export const TRIP_LIST_PATH = apiPath();

/** Sat 7 Aug, or Saturday 7 August when `long`. */
export const tripDay = (day: string, long = false) => formatStorefrontDate(day, "en", { weekday: long ? "long" : "short", day: "numeric", month: long ? "long" : "short" });
/** The admin writes prices the Finnish way, as in Settings. */
export const tripEuros = (cents: number) => formatEuros(cents, "fi");

/** Places held: a yes, and a yes that is asked again. */
export const heldPlaces = ({ coming, askedAgain }: { coming: number; askedAgain: number }) => coming + askedAgain;
export const isPast = (trip: { businessDate: string }, today: string) => trip.businessDate < today;
/** Nobody can answer or change it any more. */
export const isClosed = (trip: { status: string; businessDate: string }, today: string) => trip.status === "CANCELLED" || isPast(trip, today);

export type TripState = "CANCELLED" | "PAST" | "FULL" | "OPEN";
export function tripState(trip: { status: string; businessDate: string; places: number; coming: number; askedAgain: number }, today: string): TripState {
  if (trip.status === "CANCELLED") return "CANCELLED";
  if (isPast(trip, today)) return "PAST";
  return heldPlaces(trip) >= trip.places ? "FULL" : "OPEN";
}

export function countAnswers(people: TripPerson[]) {
  const of = (answer: TripAnswer) => people.filter((person) => person.answer === answer).length;
  return { coming: of("COMING"), askedAgain: of("ASKED_AGAIN"), notComing: of("NOT_COMING") };
}

/** From its day on, also long after it: a forgotten record still has to be paid (#1191). */
export const takesLitres = (trip: { status: string; businessDate: string }, today: string) => trip.status !== "CANCELLED" && trip.businessDate <= today;
/** Litres hold everything but the places in place, or the record and the trip would disagree (#1191). */
export const hasLitres = (trip: TripDetail) => trip.deletedSellers.length > 0 || trip.people.some(({ litres }) => litres);
export const boughtMl = (trip: TripDetail) => [...trip.people.flatMap(({ litres }) => litres ?? []), ...trip.deletedSellers].reduce((sum, { cleanMl, needsCleaningMl }) => sum + cleanMl + needsCleaningMl, 0);

/** The text for the group chat, in Finnish and then English. No names, so it is safe to share. */
export function groupTexts(trip: TripDetail) {
  const { coming, askedAgain } = countAnswers(trip.people);
  const shared = { ...trip, taken: coming + askedAgain };
  return `${groupText({ ...shared, berry: trip.berryFi }, "fi")}\n\n${groupText({ ...shared, berry: trip.berry }, "en")}`;
}
