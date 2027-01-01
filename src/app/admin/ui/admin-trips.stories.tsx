import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import type { TripAnswer } from "@/domain/picking-trip-values";
import type { TripAccess, TripDetail, TripListItem } from "../pickers/trips/trip-model";
import { TripsWorkspace } from "../pickers/trips/trips-workspace";
import { adminFont } from "./admin-font";
import { AdminToastRegion } from "./admin-messages";
import "./admin-menu.css";

/** Made-up pickers and example prices (#1189). */
const TODAY = "2027-08-01";
const PLACE = "Porin tori, Kauppatori, 28100 Pori";
const listItem = (id: string, berry: string, color: TripListItem["color"], businessDate: string, startTime: string, endTime: string, places: number, coming: number, more: Partial<TripListItem> = {}): TripListItem =>
  ({ id, productId: berry.toLowerCase(), berry, color, businessDate, startTime, endTime, meetingPlace: PLACE, places, status: "PLANNED", coming, askedAgain: 0, ...more });
const person = (pickerId: string, name: string, answer: TripAnswer | null, more: Partial<TripDetail["people"][number]> = {}) => ({ pickerId, name, inTeam: true, answer, answeredAt: answer && "2027-07-30T10:00:00.000Z", byPhone: false, litres: null, ...more });

const blueberry = listItem("t1", "Blueberry", "blue", "2027-08-07", "09:00", "13:00", 6, 3);
const raspberry = listItem("t2", "Raspberry", "pink", "2027-08-11", "17:00", "20:00", 4, 1);
const lastYear = listItem("t0", "Lingonberry", "red", "2027-07-20", "09:00", "12:00", 5, 4);
const team = [
  person("p1", "Juha Lehto", "COMING"), person("p2", "Sanna Virtanen", "NOT_COMING", { byPhone: true }),
  person("p3", "Pekka Niemi", "COMING", { byPhone: true }), person("p4", "Mari Salo", "COMING"), person("p5", "Olli Mäkinen", null),
];
function detailOf(item: TripListItem, people = team, more: Partial<TripDetail> = {}): TripDetail {
  return {
    id: item.id, productId: item.productId, businessDate: item.businessDate, startTime: item.startTime, endTime: item.endTime, meetingPlace: item.meetingPlace, places: item.places,
    cleanCents: 250, needsCleaningCents: 200, status: item.status, cancelledAt: null, version: 1, createdAt: "2027-07-28T10:00:00.000Z", updatedAt: "2027-07-28T10:00:00.000Z",
    berry: item.berry, berryFi: item.berry === "Blueberry" ? "Mustikka" : "Vadelma", color: item.color, usual: { cleanCents: 250, needsCleaningCents: 200 }, levels: { clean: "Ripe and whole, almost no leaves.", needsCleaning: "Good berries, with some leaves or unripe ones." }, today: TODAY, people, deletedSellers: [], ...more,
  } as TripDetail;
}
const usualPrices = [
  { productId: "blueberry", nameFi: "Mustikka", nameEn: "Blueberry", color: "blue", cleanCents: 250, needsCleaningCents: 200, version: 1, updatedAt: null },
  { productId: "raspberry", nameFi: "Vadelma", nameEn: "Raspberry", color: "pink", cleanCents: 400, needsCleaningCents: null, version: 1, updatedAt: null },
];

/** Answers the page's requests, because Storybook has no server. */
function answer({ trips = [lastYear, blueberry, raspberry], open = detailOf(blueberry), fails = false, waits = false, refuses }: { trips?: TripListItem[]; open?: TripDetail; fails?: boolean; waits?: boolean; refuses?: object } = {}) {
  return () => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const { pathname } = new URL(String(input), window.location.origin);
      if (!pathname.startsWith("/api/admin/")) return original(input, init);
      if (fails) return Response.json({ code: "INTERNAL_ERROR", message: "Failed" }, { status: 500 });
      if (init?.method && init.method !== "GET") return refuses ? Response.json(refuses, { status: 409 }) : Response.json({ data: { id: open.id, askedAgain: 0 } });
      if (pathname.endsWith("/picker-prices")) return Response.json({ data: usualPrices });
      if (pathname.endsWith("/picking-trips")) return Response.json({ data: { items: trips, today: TODAY } });
      if (waits) return new Promise(() => {});
      return Response.json({ data: pathname.endsWith("/t2") ? detailOf(raspberry, team.slice(0, 2).map((one, index) => ({ ...one, answer: index ? null : "COMING" as const }))) : open });
    };
    return () => { window.fetch = original; };
  };
}
const at = (query: Record<string, string> = {}) => ({ nextjs: { appDirectory: true, navigation: { pathname: "/admin/pickers/trips", query } } });
const all: TripAccess = { canManage: true, canAnswer: true, canPay: true };
const Frame = ({ children }: { children: ReactNode }) => <><div className={`admin-app ${adminFont.variable}`}><header className="ui-shell-header" style={{ margin: 0 }}><div className="ui-header-row"><h1 className="ui-header-title">Trips</h1><div id="ui-header-actions" className="ui-header-actions" /></div></header><div className="ui-shell-content" style={{ margin: 0 }}>{children}</div></div><AdminToastRegion className={adminFont.variable} /></>;
const page = (access = all) => <Frame><TripsWorkspace access={access} /></Frame>;

const meta = { title: "Admin / Trips", parameters: { layout: "fullscreen", ...at({ open: "t1" }) }, beforeEach: answer() } satisfies Meta;
export default meta;
type Story = StoryObj;
export const Trip: Story = { render: () => page() };
/** Every place is held. Writing a yes by phone for Olli is refused, and the note offers Change the trip. */
export const Full: Story = { render: () => page(), beforeEach: answer({ trips: [lastYear, { ...blueberry, places: 3 }, raspberry], open: detailOf({ ...blueberry, places: 3 }), refuses: { code: "TRIP_FULL", message: "This trip is full. Add a place first, then write the answer." } }) };
/** The prices went down, so everybody who said yes is asked again. */
export const PriceDown: Story = { render: () => page(), beforeEach: answer({ trips: [lastYear, { ...blueberry, coming: 0, askedAgain: 3 }, raspberry], open: detailOf(blueberry, team.map((one) => one.answer === "COMING" ? { ...one, answer: "ASKED_AGAIN" as const } : one), { cleanCents: 220, needsCleaningCents: 170 }) }) };
/** Pekka left the team, so the place is free again. */
export const LeftTheTeam: Story = { render: () => page(), beforeEach: answer({ open: detailOf(blueberry, team.map((one) => one.pickerId === "p3" ? { ...one, inTeam: false, answer: "NOT_COMING" as const } : one)) }) };
export const Cancelled: Story = { render: () => page(), beforeEach: answer({ trips: [lastYear, { ...blueberry, status: "CANCELLED" }, raspberry], open: detailOf(blueberry, team, { status: "CANCELLED", cancelledAt: "2027-07-31T10:00:00.000Z" }) }) };
/** May see the trips and write answers by phone, but not change them. */
export const AnswersOnly: Story = { render: () => page({ canManage: false, canAnswer: true, canPay: false }) };
export const NoTrips: Story = { render: () => page(), beforeEach: answer({ trips: [] }), parameters: at() };
export const Loading: Story = { render: () => page(), beforeEach: answer({ waits: true }) };
export const DidNotLoad: Story = { render: () => page(), beforeEach: answer({ fails: true }) };
