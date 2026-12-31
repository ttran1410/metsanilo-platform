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
const person = (pickerId: string, name: string, answer: TripDetail["people"][number]["answer"], inTeam = true, byPhone = false) => ({ pickerId, name, inTeam, answer, answeredAt: null, byPhone });
const trip = {
  id: "t1", productId: "blue", businessDate: "2027-08-07", startTime: "09:00", endTime: "13:00", meetingPlace: "Torin kulma", places: 3,
  cleanCents: 250, needsCleaningCents: 200, status: "PLANNED", cancelledAt: null, version: 4, createdAt: "", updatedAt: "",
  berry: "Blueberry", berryFi: "Mustikka", color: "blue", usual: { cleanCents: 250, needsCleaningCents: 200 }, today: TODAY,
  people: [person("p1", "Juha Testi", "ASKED_AGAIN", true, true), person("p2", "Mari Testi", "COMING"), person("p3", "Pekka Testi", "COMING", false), person("p4", "Olli Testi", null), person("p5", "Sanna Testi", "NOT_COMING", true, true)],
} as TripDetail;

let container: HTMLDivElement;
let root: Root;
let writes: Array<{ request: string; body: unknown }>;
let copied: string[];

async function server(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = new URL(String(input), "http://localhost").pathname.replace("/api/admin/", "");
  if (init?.method && init.method !== "GET") {
    writes.push({ request: `${init.method} ${path}`, body: JSON.parse(String(init.body)) });
    return Response.json({ code: "TRIP_FULL", message: "This trip is full." }, { status: 409 });
  }
  if (path === "picking-trips") return Response.json({ data: { items: [{ ...trip, coming: 3, askedAgain: 0 }], today: TODAY } });
  return Response.json({ data: trip });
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
/** The menu opened last. */
const menuItems = () => [...[...document.querySelectorAll("[role=menu]")].at(-1)!.querySelectorAll("[role=menuitem]")].map((item) => clean(shownText(item)));
async function open(access: TripAccess = { canManage: true, canAnswer: true }) {
  window.history.replaceState(null, "", "/admin/pickers/trips?open=t1");
  await act(async () => root.render(createElement("div", null, createElement("div", { id: "ui-header-actions" }), createElement(TripsWorkspace, { access }), createElement(AdminToastRegion))));
  await settle();
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  writes = []; copied = [];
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
  await open({ canManage: false, canAnswer: false });
  expect(control("Copy a text for the group")).toBeUndefined();
  expect(control("More actions for Olli Testi")).toBeUndefined();
  expect(text()).toContain("You can look, but not change trips.");
});
