// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Like Next, useSearchParams follows pushState and replaceState.
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const listeners = new Set<() => void>();
  for (const name of ["pushState", "replaceState"] as const) {
    const original = window.history[name].bind(window.history);
    window.history[name] = (...args) => { original(...args); listeners.forEach((notify) => notify()); };
  }
  const subscribe = (notify: () => void) => { listeners.add(notify); return () => listeners.delete(notify); };
  return { useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)), usePathname: () => "/admin/pickers/trips" };
});

import type { TripAccess, TripDetail } from "@/app/admin/pickers/trips/trip-model";
import { TripsWorkspace } from "@/app/admin/pickers/trips/trips-workspace";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { shownText } from "./shown-text";

/** Made-up people (#1189). Juha (asked again after a yes by phone) and Mari hold two places; Pekka left the team but still holds his yes from before. */
const TODAY = "2027-08-01";
const person = (pickerId: string, name: string, answer: TripDetail["people"][number]["answer"], inTeam = true, byPhone = false) => ({ pickerId, name, inTeam, answer, answeredAt: null, byPhone, litres: null });
const trip = {
  id: "t1", productId: "blue", businessDate: "2027-08-07", startTime: "09:00", endTime: "13:00", meetingPlace: "Torin kulma", places: 3,
  cleanCents: 250, needsCleaningCents: 200, status: "PLANNED", cancelledAt: null, version: 4, createdAt: "", updatedAt: "",
  berry: "Blueberry", berryFi: "Mustikka", color: "blue", usual: { cleanCents: 250, needsCleaningCents: 200 }, levels: { clean: "Ripe.", needsCleaning: "With leaves." }, today: TODAY, deletedSellers: [],
  people: [person("p1", "Juha Testi", "ASKED_AGAIN", true, true), person("p2", "Mari Testi", "COMING"), person("p3", "Pekka Testi", "COMING", false), person("p4", "Olli Testi", null), person("p5", "Sanna Testi", "NOT_COMING", true, true)],
} as TripDetail;

let container: HTMLDivElement;
let root: Root;
let shown: TripDetail;
/** What the next writes get, in order; then the trip is full. */
let answers: Array<() => Response>;
let writes: Array<{ request: string; body: Record<string, unknown> }>;
let copied: string[];

async function server(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = new URL(String(input), "http://localhost").pathname.replace("/api/admin/", "");
  if (init?.method && init.method !== "GET") {
    writes.push({ request: `${init.method} ${path}`, body: JSON.parse(String(init.body)) });
    const next = answers.shift();
    if (next) return next();
    return Response.json({ code: "TRIP_FULL", message: "This trip is full." }, { status: 409 });
  }
  if (path === "picking-trips") return Response.json({ data: { items: [{ ...shown, coming: 3, askedAgain: 0 }], today: TODAY } });
  return Response.json({ data: shown });
}

const clean = (text: string | null) => (text ?? "").replace(/[\u00a0\u202f]/g, " ");
const text = () => clean(shownText(document.body));
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(5); });
const control = (label: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].findLast((item) => clean(item.getAttribute("aria-label") ?? shownText(item)) === label);
async function press(label: string) {
  const found = control(label);
  expect(found, label).toBeDefined();
  await act(async () => found!.click());
  await settle();
}
async function type(label: string, value: string) {
  const name = [...document.querySelectorAll("label")].find((item) => clean(item.textContent) === label);
  const input = document.getElementById(name!.htmlFor) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  await act(async () => { input.dispatchEvent(new Event("input", { bubbles: true })); });
}
const submit = async () => {
  await act(async () => { document.querySelector("[role=dialog] form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await settle();
};
/** The menu opened last. */
const menuItems = () => [...[...document.querySelectorAll("[role=menu]")].at(-1)!.querySelectorAll("[role=menuitem]")].map((item) => clean(shownText(item)));
async function open(access: TripAccess = { canManage: true, canAnswer: true, canPay: true }) {
  window.history.replaceState(null, "", "/admin/pickers/trips?open=t1");
  await act(async () => root.render(createElement("div", null, createElement("div", { id: "ui-header-actions" }), createElement(TripsWorkspace, { access }), createElement(AdminToastRegion))));
  await settle();
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  writes = []; copied = []; answers = []; shown = trip;
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
  vi.spyOn(globalThis, "fetch").mockImplementation(server as typeof fetch);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { copied.push(value); } } });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("lets somebody out of the team only give the place back, and somebody in it say either", async () => {
  await open();
  expect(text()).toContain("Pekka TestiNot in the team");
  // "by phone" is about the answer shown, so it never stands beside Asked again.
  expect(text()).toContain("Juha TestiAsked again");
  expect(text()).not.toContain("Asked againby phone");
  expect(text()).toContain("Can't comeby phone");
  await press("More actions for Pekka Testi");
  expect(menuItems()).toEqual(["Said no by phone"]);
  await press("More actions for Olli Testi");
  expect(menuItems()).toEqual(["Said yes by phone", "Said no by phone"]);
});

it("sends the version that was read, and offers Change the trip when the trip is full", async () => {
  await open();
  await press("More actions for Olli Testi");
  await press("Said yes by phone");
  expect(writes).toEqual([{ request: "PUT picking-trips/t1/answers/p4", body: { answer: "COMING", expectedVersion: 4 } }]);
  expect(text()).toContain("This trip is full. Add a place first, then write the answer.");
  await press("Change the trip");
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("2 people have said yes.");
});

it("copies a text for the group in Finnish and English, without names", async () => {
  await open();
  await press("Copy a text for the group");
  expect(copied.map(clean)).toEqual(["Poimintaretki: mustikka, la 7.8. klo 9.00–13.00. Tapaamispaikka: Torin kulma. Maksamme litralta: puhdistetut 2,50 €, puhdistamattomat 2,00 €. Retki on täynnä.\n\nPicking trip: blueberry, Sat 7 Aug, 9.00–13.00. Meeting place: Torin kulma. We pay per litre: clean €2.50, needs cleaning €2.00. The trip is full."]);
});

it("shows nothing to change without the rights", async () => {
  await open({ canManage: false, canAnswer: false, canPay: false });
  expect(control("Copy a text for the group")).toBeUndefined();
  expect(control("More actions for Olli Testi")).toBeUndefined();
  expect(text()).toContain("You can look, but not change trips.");
});

it("records litres once when the first answer got lost, with what was typed and without a payment for somebody who may not pay (#1191)", async () => {
  shown = { ...trip, businessDate: TODAY };
  answers = [() => { throw new TypeError("Failed to fetch"); }, () => Response.json({ data: { id: "b1", number: "2027-001" } })];
  await open({ canManage: false, canAnswer: true, canPay: false });
  await press("Record litres for Mari Testi");
  const dialog = () => clean(document.querySelector("[role=dialog]")!.textContent);
  expect(dialog()).not.toContain("Paid now");
  await submit();
  expect(writes).toEqual([]);
  expect(dialog()).toContain("Look at the berries together first, then tick this.");
  await act(async () => document.querySelector<HTMLInputElement>("[role=dialog] input[type=checkbox]")!.click());
  await type("Clean, litres", "14");
  await type("Needs cleaning, litres", "1,5");
  expect(dialog()).toContain("You pay38 €");
  await submit();
  expect(dialog()).toContain("We could not reach the shop.");
  await submit();
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual(writes[0]);
  expect(writes[0]).toEqual({ request: "POST picking-trips/t1/purchases", body: { pickerId: "p2", cleanMl: 14_000, needsCleaningMl: 1500, qualityPassed: true, idempotencyKey: expect.any(String), expectedVersion: 4 } });
  expect(text()).toContain("15,5 L saved for Mari Testi");
});

it.each<[string, Partial<TripDetail>, string]>([
  ["litres", { people: trip.people.map((item) => item.pickerId === "p2" ? { ...item, litres: { cleanMl: 14_000, needsCleaningMl: 0 } } : item) }, "Mari Testi"],
  ["litres of a deleted picker", { deletedSellers: [{ cleanMl: 14_000, needsCleaningMl: 0 }] }, "Deleted picker"],
])("changes only the places of a trip with %s (#1191)", async (_, changes, seller) => {
  shown = { ...trip, ...changes };
  answers = [() => Response.json({ data: { askedAgain: 0 } })];
  await open();
  expect([...document.querySelectorAll(".ui-trip-people li")].find((row) => row.textContent?.includes(seller))?.textContent).toContain("14 L clean");
  await press("More actions for Blueberry, Saturday 7 August");
  expect(menuItems()).toEqual(["Change the trip"]);
  await press("Change the trip");
  expect(document.querySelectorAll("[role=dialog] input")).toHaveLength(1);
  await type("Places", "5");
  await submit();
  expect(writes).toEqual([{ request: "PATCH picking-trips/t1", body: { action: "change", businessDate: "2027-08-07", startTime: "09:00", endTime: "13:00", meetingPlace: "Torin kulma", places: 5, expectedVersion: 4, expectedUpdatedAt: "" } }]);
});
