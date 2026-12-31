// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Like Next, useSearchParams follows pushState, replaceState and Back.
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (notify: () => void) => { window.addEventListener("popstate", notify); return () => window.removeEventListener("popstate", notify); };
  return {
    useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
    useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
    usePathname: () => "/admin/availability",
  };
});

import { Availability } from "@/app/admin/availability/availability-page";
import { parseLitres, type AvailabilityData } from "@/app/admin/availability/day-model";
import { groupBlockedDates, planDays, remainingHarvest, WEEKDAYS } from "@/app/admin/availability/plan-dates";
import { planLimitError } from "@/app/admin/availability/requests";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { shownText } from "./shown-text";

type Row = AvailabilityData["rows"][number];
type Day = Row["availability"];
type PlanBody = { productId: string; dates: string[]; capacityMl: number; capacityOverrides?: { date: string; capacityMl: number }[]; expectedRows?: { date: string; version: number | null }[] };

// Wednesday. The week is Mon 10 to Sun 16 August.
const TODAY = "2099-08-12";
const products = [{ id: "blue", nameFi: "Mustikka", nameEn: "Blueberry", color: "blue" as const }, { id: "red", nameFi: "Puolukka", nameEn: "Lingonberry", color: "red" as const }];
const everything = { canManage: true, canClose: true, canOverrideCutoff: true, canReadOrders: true, canReadProducts: true, canReadWaitingList: false };
const harvest = { id: "h1", productId: "blue", startDate: "2099-08-01", endDate: "2099-08-31", archivedAt: null, status: "ACTIVE", effectiveStatus: "ACTIVE", pause: null };

/** `sells` is the server's answer: false for a day that customers cannot order, whatever its litres (#1238). */
function row(date: string, values: Partial<Day> = {}, mask: Row["mask"] = null, sells = mask === null): Row {
  const day = { id: `blue-${date}`, productId: "blue", businessDate: date, seasonId: null, capacityMl: 100_000, reservedMl: 30_000, acceptsOrders: true, manualSoldOut: false, manualSoldOutReason: null, cutoffOverride: null, version: 4, ...values };
  return { availability: day, mask, sells } as Row;
}
const closed = { manualSoldOut: true, acceptsOrders: false, manualSoldOutReason: "Unsafe weather" };

let container: HTMLDivElement;
let root: Root;
let phone: boolean;
let rows: Row[];
let enforced: boolean;
let harvests: object[];
let saleDates: [string, string];
let active: boolean;
let reads: string[];
let writes: Array<{ path: string; body: Record<string, unknown> & { plans?: PlanBody[] } }>;
/** What the next changes answer instead of being done. */
let refusals: Array<Response | Error>;
/** How long a change takes. */
let saveMs: number;
let planEntry: (date: string) => object;
/** Who waits, for a reader of the waiting list (#1197). */
let waiting: Array<{ productId: string; date: string; people: number; wantedMl: number; toContact: number; freeMl: number }>;
let waitingReads: string[];
/** Everybody in line for the blueberry, on any day and without one (#1209). */
let inLine: number;

const find = (productId: string, date: string) => rows.find(({ availability: day, mask }) => mask === null && day.productId === productId && day.businessDate === date)?.availability;
const refuse = (code: string, message: string, status = 409) => Response.json({ code, message }, { status });
const litresOf = (plan: PlanBody, date: string) => plan.capacityOverrides?.find((own) => own.date === date)?.capacityMl ?? plan.capacityMl;

async function server(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(String(input), "http://localhost");
  if (url.pathname === "/api/admin/waiting-list/days") {
    waitingReads.push(url.search);
    const [from, to, productId] = ["from", "to", "productId"].map((name) => url.searchParams.get(name));
    return Response.json({ data: { days: waiting.filter((day) => day.date >= from! && day.date <= to! && (!productId || day.productId === productId)), waiting: inLine ? [{ productId: "blue", people: inLine }] : [] } });
  }
  const path = url.pathname.replace("/api/admin/availability", "");
  if (!init?.method || init.method === "GET") {
    reads.push(url.search);
    const startDate = url.searchParams.get("startDate")!;
    return Response.json({ data: { startDate, today: TODAY, rows, sharedSeasonsEnforced: enforced, products: products.map(({ id, nameFi, nameEn }) => ({ id, nameFi, nameEn, active, availableFrom: saleDates[0], availableThrough: saleDates[1], seasons: id === "blue" ? harvests : [] })) } });
  }
  const body = JSON.parse(String(init.body));
  writes.push({ path, body });
  if (path === "/plan") {
    return Response.json({ data: { productId: body.productId, assignments: [], entries: (body as PlanBody).dates.map((date) => {
      const day = find(body.productId, date);
      const nextCapacityMl = litresOf(body, date);
      return { date, availabilityId: day?.id ?? null, version: day?.version ?? null, currentCapacityMl: day?.capacityMl ?? null, reservedMl: day?.reservedMl ?? 0, legacyReservation: null, nextCapacityMl, block: null, canApply: nextCapacityMl >= (day?.reservedMl ?? 0), ...planEntry(date) };
    }) } });
  }
  if (saveMs) await new Promise((resolve) => setTimeout(resolve, saveMs));
  const refusal = refusals.shift();
  if (refusal instanceof Error) throw refusal;
  if (refusal) return refusal;
  if (path === "/plan/batch") {
    for (const plan of body.plans as PlanBody[]) for (const date of plan.dates) {
      const day = find(plan.productId, date);
      if (day) Object.assign(day, { capacityMl: litresOf(plan, date), version: day.version + 1 });
      else rows.push(row(date, { id: `${plan.productId}-${date}`, productId: plan.productId, capacityMl: litresOf(plan, date), reservedMl: 0, version: 1 }));
    }
  } else {
    const day = rows.find(({ availability }) => `/${availability.id}` === path)!.availability;
    if (body.expectedVersion !== day.version) return refuse("STALE_VERSION", "Availability changed");
    if (body.operation === "CAPACITY") day.capacityMl = body.capacityMl;
    if (body.operation === "SOLD_OUT") Object.assign(day, { manualSoldOut: body.manualSoldOut, acceptsOrders: !body.manualSoldOut, manualSoldOutReason: body.soldOutReason ?? null });
    if (body.operation === "CUTOFF") day.cutoffOverride = body.cutoffOverride;
    day.version += 1;
    return Response.json({ data: day });
  }
  return Response.json({ data: {} });
}

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
let opened = 0;
async function open(query = "", permissions = everything, berries = products) {
  window.history.replaceState(null, "", `/admin/availability${query && `?${query}`}`);
  await act(async () => root.render(createElement("div", null,
    createElement("span", { id: "ui-header-back" }), createElement("h1", { id: "ui-header-heading" }), createElement("div", { id: "ui-header-actions" }),
    createElement(Availability, { key: ++opened, products: berries, today: TODAY, permissions }), createElement(AdminToastRegion))));
  await settle();
}
const clean = (text: string | null | undefined) => (text ?? "").replace(/ | /g, " ");
const text = (selector?: string) => { const element = selector ? document.querySelector(selector) : container; return element ? clean(shownText(element)) : ""; };
const panel = () => text(".ui-avail-panel");
const dialog = () => text("[role=dialog], [role=alertdialog]");
const address = () => Object.fromEntries(new URLSearchParams(window.location.search));
const control = (label: string) => [...document.querySelectorAll<HTMLElement>("button, a, label")].findLast((item) => clean(item.getAttribute("aria-label") ?? shownText(item)) === label);
async function press(label: string) {
  const found = control(label);
  expect(found, label).toBeDefined();
  await act(async () => found!.click());
  await settle();
}
const cell = (date: string, productId = "blue") => container.querySelector<HTMLButtonElement>(`[data-cell="${productId}/${date}"]`)!;
const cellText = (date: string, productId = "blue") => clean(cell(date, productId).getAttribute("aria-label"));
async function choose(date: string, productId = "blue") { await act(async () => cell(date, productId).click()); await settle(); }
async function type(label: string, value: string) {
  const id = [...document.querySelectorAll("label")].findLast((item) => clean(shownText(item)) === label)!.htmlFor;
  const input = document.getElementById(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
const saves = () => writes.filter(({ path }) => path !== "/plan");

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  phone = false;
  enforced = false;
  harvests = [];
  saleDates = ["2099-08-01", "2099-08-31"];
  active = true;
  reads = [];
  writes = [];
  refusals = [];
  saveMs = 0;
  planEntry = () => ({});
  waiting = [];
  inLine = 0;
  waitingReads = [];
  rows = [row("2099-08-11", { reservedMl: 80_000 }), row("2099-08-12"), row("2099-08-13", { ...closed, reservedMl: 10_000 }), row("2099-08-14", { capacityMl: 30_000 }), row("2099-08-12", { id: "red-2099-08-12", productId: "red", capacityMl: 60_000, reservedMl: 5_000 })];
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: phone, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
  vi.spyOn(globalThis, "fetch").mockImplementation(server as typeof fetch);
  for (const write of ["pushState", "replaceState"] as const) {
    const original = window.history[write].bind(window.history);
    vi.spyOn(window.history, write).mockImplementation((...args) => { original(...args); window.dispatchEvent(new Event("popstate")); });
  }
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

describe("the week", () => {
  it("shows what is left of every berry on every day, and what was reserved on past days", async () => {
    await open();
    expect(reads).toEqual(["?startDate=2099-08-10&days=7"]);
    expect(["10", "11", "12", "13", "14"].map((day) => cellText(`2099-08-${day}`))).toEqual([
      "Blueberry, Mon 10: no plan", "Blueberry, Tue 11: 80 L of 100 L reserved", "Blueberry, Today: 70 L left, 30 L of 100 L reserved", "Blueberry, Thu 13: closed, 10 L of 100 L reserved", "Blueberry, Fri 14: 0 L left, 30 L of 30 L reserved",
    ]);
    expect(cellText("2099-08-12", "red")).toBe("Lingonberry, Today: 55 L left, 5 L of 60 L reserved");
    // A closed day has litres planned but none to sell.
    expect(text(".ui-avail-week")).toContain("125 L left of 290 L");
    expect(text(".ui-avail-total")).toBe("All berries0 L reserved80 L reserved125 L left0 L left0 L left0 L left0 L left");
    expect(panel()).toContain("BlueberryWed 12 August");
  });

  it("opens the day and berry of the address, also of links made for the old views, and moves by week", async () => {
    await open("view=MONTH&seasonId=h1&startDate=2099-08-20&productId=red");
    expect(reads).toEqual(["?startDate=2099-08-17&days=7"]);
    expect(panel()).toContain("LingonberryThu 20 August");
    await press("Previous week");
    expect(address()).toEqual({ productId: "red" });
    expect(panel()).toContain("LingonberryWed 12 August");
    await press("Next week");
    expect(address()).toEqual({ productId: "red", startDate: "2099-08-17" });
    await press("Today");
    expect(address()).toEqual({ productId: "red" });
    await open("startDate=2099-02-30");
    expect(reads.at(-1)).toBe("?startDate=2099-08-10&days=7");
  });

  it("moves with the arrow keys, and stops at the edge of the week", async () => {
    await open();
    const key = async (name: string) => { await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }))); await settle(); };
    cell(TODAY).focus();
    await key("ArrowDown");
    expect(document.activeElement).toBe(cell(TODAY, "red"));
    await key("ArrowDown");
    await key("ArrowLeft");
    await key("ArrowLeft");
    await key("ArrowLeft");
    expect(document.activeElement).toBe(cell("2099-08-10", "red"));
    expect(address()).toEqual({ productId: "red", startDate: "2099-08-10" });
    expect([...container.querySelectorAll("[data-cell][tabindex='0']")]).toEqual([cell("2099-08-10", "red")]);
  });

  it("offers to load again when it did not load", async () => {
    vi.mocked(fetch).mockImplementationOnce(async () => refuse("INTERNAL_ERROR", "Failed", 500));
    await open();
    expect(text()).toContain("Availability did not load");
    await press("Try again");
    expect(cellText(TODAY)).toContain("70 L left");
  });
});

describe("the capacity of one day", () => {
  it("saves the litres with the version it showed, and then shows the new numbers", async () => {
    await open();
    expect(control("Save day")).toBeUndefined();
    await type("Capacity", "110");
    expect(panel()).toContain("Left to sell80 L");
    expect(control("5 litres more")).toBeDefined();
    await press("Save day");
    expect(saves()).toEqual([{ path: "/blue-2099-08-12", body: { operation: "CAPACITY", expectedVersion: 4, capacityMl: 110_000 } }]);
    expect(text()).toContain("Blueberry today is now 110 L");
    expect(cellText(TODAY)).toBe("Blueberry, Today: 80 L left, 30 L of 110 L reserved");
    expect(control("Save day")).toBeUndefined();
  });

  it("keeps the keyboard focus in the panel when its button goes, a question closes or the lowest amount is reached", async () => {
    find("blue", TODAY)!.capacityMl = 35_000;
    await open();
    control("5 litres less")!.focus();
    await press("5 litres less");
    expect(document.activeElement).toBe(control("5 litres less"));
    await type("Capacity", "40");
    control("Save day")!.focus();
    await press("Save day");
    expect(document.activeElement).toBe(container.querySelector(".ui-avail-panel input"));
    const box = control("Close this day to customers")!.querySelector("input")!;
    box.focus();
    await press("Close this day to customers");
    await press("Close the day");
    expect(document.activeElement).toBe(box);
  });

  it("never goes below the reserved litres", async () => {
    await open();
    await type("Capacity", "29,9");
    await press("Save day");
    expect(panel()).toContain("At least 30 L, because that is already reserved.");
    await type("Capacity", "many");
    expect(panel()).toContain("Write the litres, for example 120.");
    expect(writes).toEqual([]);
    await type("Capacity", "32");
    await press("Save day");
    writes = [];
    await press("5 litres less");
    expect(saves().map(({ body }) => body.capacityMl)).toEqual([30_000]);
    expect(panel()).toContain("Saved. 30 L are reserved, so this is the lowest.");
    await press("5 litres less");
    expect(saves()).toHaveLength(1);
    await settle(10_000);
    expect(panel()).toContain("This is the lowest possible: 30 L are reserved.");
  });

  it("plans a day that has no litres yet, without the plan form (#932)", async () => {
    await open("startDate=2099-08-15");
    expect(cellText("2099-08-15")).toBe("Blueberry, Sat 15: no plan");
    await type("Capacity", "50");
    await press("Save day");
    expect(writes.map(({ path }) => path)).toEqual(["/plan", "/plan/batch"]);
    expect(writes[1].body.plans).toMatchObject([{ productId: "blue", dates: ["2099-08-15"], capacityMl: 50_000, expectedRows: [{ date: "2099-08-15", version: null }] }]);
    expect(cellText("2099-08-15")).toBe("Blueberry, Sat 15: 50 L left, 0 L of 50 L reserved");
  });

  it.each([
    ["after the sale dates", "2099-09-02", false, [], "Sales end on Monday 31 August. Litres can be set only for 1 Aug – 31 Aug"],
    ["without a harvest", "2099-09-02", true, [harvest], "No harvest covers this day. Litres can be set only for days of a harvest."],
    ["in two harvests", "2099-08-15", true, [harvest, { ...harvest, id: "h2" }], "More than one harvest covers this day. Correct the harvest dates first."],
    ["that is over", "2099-08-11", false, [], "A past day cannot be changed."],
  ])("says why a day %s takes no litres", async (_label, date, switchOn, covering, why) => {
    enforced = switchOn;
    harvests = covering;
    await open(`startDate=${date}`);
    expect(panel()).toContain(why);
    expect(control("5 litres more")).toBeUndefined();
    expect(control("Close this day to customers")).toBeUndefined();
    expect(control("Go to 1 August")).toBeUndefined();
  });

  it("says when sales start, also of an active season, and opens that day", async () => {
    rows = [];
    saleDates = ["2100-01-04", "2100-01-31"];
    harvests = [{ ...harvest, startDate: "2100-01-04", endDate: "2100-01-31" }];
    await open();
    expect(panel()).toContain("Sales start on Monday 4 January 2100. Litres can be set only for 4 Jan – 31 Jan, also when the season is already active.");
    await press("Go to 4 January");
    expect(address()).toEqual({ productId: "blue", startDate: "2100-01-04" });
    expect(panel()).toContain("Mon 4 January");
    expect(control("5 litres more")).toBeDefined();
    // The button is gone, so the keyboard goes on from the day it opened.
    expect(document.activeElement).toBe(cell("2100-01-04"));
  });

  it("says that sales have ended", async () => {
    rows = [];
    saleDates = ["2099-07-01", "2099-08-10"];
    await open();
    expect(panel()).toContain("Sales ended on Monday 10 August.");
  });

  it("names the next harvest that takes litres once shared seasons decide", async () => {
    rows = [];
    enforced = true;
    const later = (id: string, startDate: string, values = {}) => ({ ...harvest, id, startDate, endDate: startDate, effectiveStatus: "UPCOMING", ...values });
    harvests = [later("h4", "2099-09-20"), later("h3", "2099-09-10"), later("h2", "2099-09-05", { effectiveStatus: "COMPLETED" }), later("h1", "2099-09-04", { archivedAt: "2099-01-01", effectiveStatus: "ARCHIVED" })];
    await open();
    expect(panel()).toContain("No harvest covers this day. The next one starts on Thursday 10 September.");
    await press("Go to 10 September");
    expect(control("5 litres more")).toBeDefined();
  });

  it("does not say that sales ended for a new berry, which gets a passed day until it has dates", async () => {
    rows = [];
    saleDates = ["2099-08-11", "2099-08-11"];
    await open();
    expect(panel()).toContain("No sale dates cover this day. Add the berry to a season first.");
    expect(panel()).not.toContain("Sales ended");
  });

  it.each([["this week", "2099-08-14", "Fri 14 August", "14 August"], ["another week", "2099-08-20", "Thu 20 August", "20 August"]])("opens the first day of sales on a phone too, %s", async (_label, first, shown, name) => {
    phone = true;
    saleDates = [first, "2099-08-31"];
    rows = [];
    await open();
    await act(async () => container.querySelector<HTMLButtonElement>(".ui-avail-berries button")!.click());
    await settle();
    expect(dialog()).toContain("Sales start on ");
    control(`Go to ${name}`)!.focus();
    await press(`Go to ${name}`);
    expect(dialog()).toContain(`Blueberry, ${shown}`);
    expect(control("5 litres more")).toBeDefined();
    expect(document.querySelector("[role=dialog]")!.contains(document.activeElement)).toBe(true);
  });

  it("asks before unsaved litres are lost", async () => {
    await open();
    await type("Capacity", "110");
    await choose("2099-08-14");
    expect(dialog()).toContain("Leave without saving?");
    await press("Keep editing");
    expect(panel()).toContain("Left to sell80 L");
    await choose("2099-08-14");
    await press("Discard the change");
    expect(panel()).toContain("Fri 14 August");
    await choose(TODAY);
    expect(panel()).toContain("Left to sell70 L");
    expect(writes).toEqual([]);
  });

  it("drops what was typed when somebody else changed the day, and shows the newest numbers (#806)", async () => {
    await open();
    await type("Capacity", "110");
    find("blue", TODAY)!.capacityMl = 50_000;
    refusals = [refuse("STALE_VERSION", "Availability changed")];
    await press("Save day");
    expect(panel()).toContain("This day changed meanwhile.");
    expect(panel()).toContain("Left to sell20 L");
    expect(control("Save day")).toBeUndefined();
    expect(reads).toHaveLength(2);

    // A second try goes to the version that was loaded, also for the cutoff.
    find("blue", TODAY)!.version = 9;
    refusals = [refuse("STALE_VERSION", "Availability changed")];
    await press("Take orders after the daily cutoff");
    expect(panel()).toContain("This day changed meanwhile.");
    await press("Take orders after the daily cutoff");
    await type("Capacity", "60");
    await press("Save day");
    expect(saves().slice(-2).map(({ body }) => body)).toEqual([{ operation: "CUTOFF", expectedVersion: 9, cutoffOverride: "OPEN" }, { operation: "CAPACITY", expectedVersion: 10, capacityMl: 60_000 }]);
    expect(panel()).not.toContain("This day changed meanwhile.");
  });

  it("does not say that nothing was saved when no answer came, and keeps the litres when the server refuses", async () => {
    await open();
    await type("Capacity", "110");
    refusals = [new TypeError("Failed to fetch")];
    await press("Save day");
    expect(panel()).toContain("It is not known if this was saved.");
    await type("Capacity", "110");
    refusals = [refuse("PLANNING_BLOCKED", "The harvest is completed")];
    await press("Save day");
    expect(panel()).toContain("The day was not changed. The harvest is completed.");
    expect(control("Save day")).toBeDefined();
  });
});

describe("who waits for a day (#1197)", () => {
  const reader = { ...everything, canReadWaitingList: true };

  it("shows who waits on the day, in the panel and on a phone, and asks nothing without the right", async () => {
    waiting = [{ productId: "blue", date: TODAY, people: 2, wantedMl: 30_000, toContact: 0, freeMl: 70_000 }];
    await open();
    expect(waitingReads).toEqual([]);
    expect(cellText(TODAY)).not.toContain("waiting");

    await open("", reader);
    expect(waitingReads).toEqual(["?from=2099-08-10&to=2099-08-16"]);
    expect(cellText(TODAY)).toBe("Blueberry, Today: 70 L left, 30 L of 100 L reserved, 2 waiting");
    expect(cellText("2099-08-14")).not.toContain("waiting");
    expect(panel()).toContain("Waiting2 people, 30 L");
    expect(control("See who waits")!.getAttribute("href")).toBe("/admin/waiting-list?view=waiting&productId=blue");
    await choose("2099-08-14");
    expect(panel()).not.toContain("Waiting");

    phone = true;
    await open("", reader);
    expect(text(".ui-avail-berries")).toContain("30 L reserved of 100 L. Waiting: 2 people, 30 L");

    // Nobody waits for this day, but somebody does for the berry (#1209).
    waiting = [];
    inLine = 1;
    await open("", reader);
    await act(async () => document.querySelector<HTMLElement>(".ui-avail-berries button")!.click());
    await settle();
    expect(dialog()).toContain("1 person is waiting.");
    expect(control("See who")!.getAttribute("href")).toBe("/admin/waiting-list?view=waiting&productId=blue");
  });

  it("says after a save who on the list can get the litres now, and leads to them", async () => {
    waiting = [{ productId: "blue", date: TODAY, people: 1, wantedMl: 20_000, toContact: 0, freeMl: 70_000 }];
    inLine = 1;
    await open("", reader);
    waiting[0].toContact = 1;
    await type("Capacity", "110");
    await press("Save day");
    expect(text()).toContain("Blueberry today is now 110 L. 1 person who waits can get them");
    expect(control("See who")!.getAttribute("href")).toBe("/admin/waiting-list?view=to_contact&productId=blue");
    // The week asks again, so the panel leads to them too.
    expect(control("See who can get them")!.getAttribute("href")).toBe("/admin/waiting-list?view=to_contact&productId=blue");

    waiting[0].toContact = 0;
    await type("Capacity", "120");
    await press("Save day");
    expect(text()).toContain("Blueberry today is now 120 L. 1 person is waiting");
    expect(text()).not.toContain("can get them");
    expect(control("See who")!.getAttribute("href")).toBe("/admin/waiting-list?view=waiting&productId=blue");
  });

  it("says once after a plan of many days how many wait in all, apart from who can get litres, and only with the right (#1209)", async () => {
    waiting = [{ productId: "blue", date: "2099-08-13", people: 1, wantedMl: 20_000, toContact: 1, freeMl: 60_000 }];
    inLine = 3;
    const plan = async () => { await press("Plan capacity"); await type("Litres a day", "60"); await press("See what changes"); await press("Apply plan"); };
    await open("", reader);
    await plan();
    expect(text()).toContain("Plan applied to 5 days. 3 people are waiting. 1 person who waits can get them");
    expect(waitingReads).toContain("?from=2099-08-12&to=2099-08-16&productId=blue");
    expect(control("See who")!.getAttribute("href")).toBe("/admin/waiting-list?view=to_contact&productId=blue");
  });

  it("asks nothing about the list for a planner who may not read it (#1209)", async () => {
    inLine = 3;
    await open();
    await press("Plan capacity");
    await type("Litres a day", "60");
    await press("See what changes");
    await press("Apply plan");
    expect(text()).toContain("Plan applied to 5 days");
    expect(text()).not.toContain("waiting");
    expect(waitingReads).toEqual([]);
  });
});

describe("changing a day by 5 litres (#1166)", () => {
  const busy = (label: string) => control(label)!.getAttribute("aria-busy");

  it("saves one press at once, shows it on the button, and says Saved as long as the message stays", async () => {
    saveMs = 100;
    await open();
    await press("5 litres less");
    const shows = (icon: string) => control("5 litres less")!.querySelector(`.lucide-${icon}`) !== null;
    expect([busy("5 litres less"), busy("5 litres more"), shows("loader-circle")]).toEqual(["true", null, true]);
    expect(panel()).toContain("Saving…");
    expect(control("Save day")).toBeUndefined();
    await settle(100);
    expect(saves()).toEqual([{ path: "/blue-2099-08-12", body: { operation: "CAPACITY", expectedVersion: 4, capacityMl: 95_000, source: "QUICK_ADJUST" } }]);
    expect(cellText(TODAY)).toBe("Blueberry, Today: 65 L left, 30 L of 95 L reserved");
    expect(text()).toContain("Blueberry today is now 95 L");
    expect(busy("5 litres less")).toBeNull();
    expect([shows("check"), shows("loader-circle")]).toEqual([true, false]);
    await settle(1_500);
    expect([shows("check"), shows("minus")]).toEqual([false, true]);
    expect(panel()).toContain("Saved");
    await settle(8_500);
    expect(panel()).not.toContain("Saved");
    expect(panel()).toContain("− and + save at once, 5 L at a time.");
  });

  it("counts every quick press, also one made while the new numbers load, without a conflict", async () => {
    saveMs = 100;
    await open();
    for (const label of ["5 litres more", "5 litres more", "5 litres more"]) await press(label);
    expect(panel()).toContain("Left to sell85 L");
    await settle(100);
    await settle(100);
    expect(saves().map(({ body }) => [body.expectedVersion, body.capacityMl])).toEqual([[4, 105_000], [5, 115_000]]);

    let show = () => {};
    vi.mocked(fetch).mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.method || init.method === "GET") await new Promise<void>((resolve) => { show = resolve; });
      return server(input, init);
    }) as typeof fetch);
    await press("5 litres less");
    await settle(100);
    await press("5 litres less");
    await settle(100);
    await act(async () => show());
    await settle();
    expect(saves().slice(2).map(({ body }) => [body.expectedVersion, body.capacityMl])).toEqual([[6, 110_000], [7, 105_000]]);
    expect(cellText(TODAY)).toBe("Blueberry, Today: 75 L left, 30 L of 105 L reserved");
    expect(panel()).not.toContain("changed meanwhile");
  });

  it("finishes the presses when another day or week is chosen, and changes no other day", async () => {
    saveMs = 100;
    await open();
    await press("5 litres more");
    await press("5 litres more");
    await choose("2099-08-14");
    expect(dialog()).toBe("");
    // A press here would not know yet which numbers are the newest.
    await press("5 litres more");
    await press("Next week");
    await settle(200);
    expect(saves().map(({ path, body }) => [path, body.capacityMl])).toEqual([["/blue-2099-08-12", 105_000], ["/blue-2099-08-12", 110_000]]);
    await press("Previous week");
    expect(cellText(TODAY)).toContain("of 110 L reserved");
    await choose("2099-08-14");
    await press("5 litres more");
    await settle(100);
    expect(saves().at(-1)).toMatchObject({ path: "/blue-2099-08-14", body: { capacityMl: 35_000 } });
  });

  it("keeps and asks about litres typed while a press is saved", async () => {
    saveMs = 100;
    await open();
    await press("5 litres more");
    await type("Capacity", "140");
    await choose("2099-08-14");
    expect(dialog()).toContain("Leave without saving?");
    await press("Keep editing");
    await settle(100);
    expect(cellText(TODAY)).toContain("of 105 L reserved");
    expect(panel()).toContain("Left to sell110 L");
    await press("Save day");
    await settle(100);
    expect(saves().at(-1)!.body).toEqual({ operation: "CAPACITY", expectedVersion: 5, capacityMl: 140_000 });
  });

  it.each([
    ["somebody else changed the day", () => refuse("STALE_VERSION", "Availability changed"), "This day changed meanwhile. Your last press was not saved."],
    ["the server refuses", () => refuse("PLANNING_BLOCKED", "The harvest is completed"), "The day was not changed. The harvest is completed."],
    ["no answer came", () => new TypeError("Failed to fetch"), "It is not known if this was saved."],
  ])("drops the waiting presses and shows the newest numbers when %s", async (_label, answer, why) => {
    saveMs = 100;
    await open();
    await press("5 litres more");
    await press("5 litres more");
    Object.assign(find("blue", TODAY)!, { capacityMl: 50_000, version: 9 });
    refusals = [answer()];
    await settle(100);
    await settle();
    expect(panel()).toContain(why);
    expect(panel()).toContain("Left to sell20 L");
    expect(panel()).not.toContain("Saved");
    expect(saves()).toHaveLength(1);
    // Without an answer the page also checks the connection, which has no parameters.
    expect(reads.filter(Boolean)).toHaveLength(2);
    await press("5 litres more");
    await settle(100);
    expect(saves()[1].body).toMatchObject({ expectedVersion: 9, capacityMl: 55_000 });
    expect(panel()).not.toContain(why);
  });

  it("names the day that was not saved when another one is open by then", async () => {
    saveMs = 100;
    refusals = [refuse("STALE_VERSION", "Availability changed")];
    await open();
    await press("5 litres more");
    await choose("2099-08-14");
    await settle(100);
    expect(panel()).toContain("Blueberry today changed meanwhile.");
  });

  it("never saves a typed amount by itself, and saves presses again after Save", async () => {
    await open();
    await type("Capacity", "1000");
    await press("5 litres less");
    expect(writes).toEqual([]);
    expect(panel()).toContain("Left to sell965 L");
    expect(panel()).toContain("Not saved yet.");
    await press("Discard");
    expect(panel()).toContain("Left to sell70 L");
    await type("Capacity", "120");
    await press("Save day");
    await press("5 litres less");
    expect(saves().map(({ body }) => body.capacityMl)).toEqual([120_000, 115_000]);
  });

  it("drops litres typed while a press meets a newer version (#806), and keeps them when it is refused", async () => {
    saveMs = 100;
    await open();
    for (const [answer, left] of [[refuse("PLANNING_BLOCKED", "The harvest is completed"), "110 L"], [refuse("STALE_VERSION", "Availability changed"), "70 L"]] as const) {
      refusals = [answer];
      await press("5 litres more");
      await type("Capacity", "140");
      await settle(100);
      expect(panel()).toContain(`Left to sell${left}`);
      if (control("Discard")) await press("Discard");
    }
  });

  it("stops saying Saved when another change starts", async () => {
    await open();
    await press("5 litres less");
    saveMs = 100;
    await press("Take orders after the daily cutoff");
    expect(panel()).not.toContain("Saved");
    await settle(100);
    expect(saves()).toHaveLength(2);
  });

  it("only changes what is typed on a day without a plan", async () => {
    await open("startDate=2099-08-15");
    expect(panel()).toContain("Type the litres for this day, then save.");
    await press("5 litres more");
    await press("5 litres more");
    expect(writes).toEqual([]);
    await press("Save day");
    expect(saves()[0].body.plans).toMatchObject([{ dates: ["2099-08-15"], capacityMl: 10_000 }]);
  });
});

describe("closing and reopening a day", () => {
  it("closes with a reason, and the message leads to reopening", async () => {
    await open();
    await press("Close this day to customers");
    expect(dialog()).toContain("Close Wednesday 12 August?");
    await press("Another reason");
    await press("Close the day");
    expect(dialog()).toContain("Write a short reason.");
    await type("Your reason", " Tractor broke ");
    await press("Close the day");
    expect(saves()).toEqual([{ path: "/blue-2099-08-12", body: { operation: "SOLD_OUT", expectedVersion: 4, manualSoldOut: true, soldOutReason: "Tractor broke" } }]);
    expect(dialog()).toBe("");
    expect(cellText(TODAY)).toContain("closed");
    expect(panel()).toContain("Closed: Tractor broke");
    expect(text()).toContain("Today is closed for blueberry");
    expect(control("Reopen")!.getAttribute("href")).toBe("/admin/availability?startDate=2099-08-12&productId=blue&reopen=1");

    await open("startDate=2099-08-12&productId=blue&reopen=1");
    expect(dialog()).toContain("Reopen Wednesday 12 August?Blueberry, closed: Tractor broke");
    expect(dialog()).toContain("70 L will be on sale.");
    await press("Reopen the day");
    expect(saves()[1].body).toEqual({ operation: "SOLD_OUT", expectedVersion: 5, manualSoldOut: false });
    expect(cellText(TODAY)).toContain("70 L left");
    expect(address()).not.toHaveProperty("reopen");
  });

  it("does not reopen a day without litres left", async () => {
    Object.assign(find("blue", TODAY)!, closed, { capacityMl: 30_000 });
    await open("reopen=1");
    expect(dialog()).toContain("No litres are left to sell. All 30 L are reserved. Raise the capacity first.");
    expect(control("Reopen the day")).toHaveProperty("disabled", true);
  });

  it("closes the question when the day changed meanwhile", async () => {
    await open();
    await press("Close this day to customers");
    refusals = [refuse("STALE_VERSION", "Availability changed")];
    await press("Close the day");
    expect(dialog()).toBe("");
    expect(panel()).toContain("This day changed meanwhile.");
  });

  it("lets one day take orders after the cutoff", async () => {
    await open();
    await press("Take orders after the daily cutoff");
    await press("Take orders after the daily cutoff");
    expect(saves().map(({ body }) => body)).toEqual([{ operation: "CUTOFF", expectedVersion: 4, cutoffOverride: "OPEN" }, { operation: "CUTOFF", expectedVersion: 5, cutoffOverride: null }]);
  });
});

describe("days with rows customers cannot order from", () => {
  const old = () => row(TODAY, { id: "old", reservedMl: 20_000, version: 9 }, "HARVEST_COVERS");

  it.each([["first", 0], ["last", 1]])("changes the row customers order from when the old row comes %s (#722)", async (_label, position) => {
    rows = [row(TODAY, { id: "harvest", seasonId: "h1", capacityMl: 70_000, reservedMl: 0 })];
    rows.splice(position, 0, old());
    await open();
    // The old row adds only the litres that its orders hold (#755).
    expect(cellText(TODAY)).toBe("Blueberry, Today: 70 L left, 20 L of 90 L reserved");
    expect(panel()).toContain("Reserved0 L");
    expect(panel()).toMatch(/On other rows.*leave litres for them\.20 L/);
    await press("5 litres more");
    await press("Close this day to customers");
    await press("Close the day");
    expect(saves().map(({ path }) => path)).toEqual(["/harvest", "/harvest"]);
  });

  it("does not offer an old row's litres once shared seasons decide, and says that a change does not affect sales (#854, #886)", async () => {
    enforced = true;
    rows = [row(TODAY, {}, null, false)];
    await open();
    expect(cellText(TODAY)).toBe("Blueberry, Today: closed, 30 L of 30 L reserved");
    expect(panel()).toContain("No harvest covers this day, so customers cannot order from it.");
    expect(panel()).toContain("Left to sell0 L");
    await press("Close this day to customers");
    expect(dialog()).toContain("this does not change sales");
    await press("Close the day");
    expect(text()).toContain("Today is closed for blueberry. Sales did not change");
  });
});

describe("days of a harvest that does not take orders now (#1238)", () => {
  const states: Array<[string, string, object, string]> = [
    ["a paused harvest", "Paused", { status: "PAUSED", effectiveStatus: "PAUSED", pause: "ASSIGNMENT_NOT_ACTIVE" }, "The harvest of this day is paused, so customers cannot order. The litres do not sell until it is resumed."],
    ["a paused season", "Paused", { status: "ACTIVE", effectiveStatus: "PAUSED", pause: "SEASON_NOT_ACTIVE" }, "The season of this day is paused, so customers cannot order. The litres do not sell until it is resumed."],
    ["a harvest that has not started", "Not started", { status: "UPCOMING", effectiveStatus: "UPCOMING" }, "The harvest of this day has not started, so customers cannot order. The litres do not sell until it starts."],
    ["a season that has not started", "Not started", { status: "ACTIVE", effectiveStatus: "UPCOMING" }, "The season of this day has not started, so customers cannot order. The litres do not sell until it starts."],
  ];
  const day = (values: Partial<Day> = {}) => row(TODAY, { seasonId: "h1", ...values }, null, false);
  beforeEach(() => { enforced = true; });

  it.each(states)("leaves nothing to sell on a day of %s, and keeps its plan in view", async (_label, word, state, why) => {
    harvests = [{ ...harvest, ...state }];
    rows = [day()];
    await open();
    expect(cellText(TODAY)).toBe(`Blueberry, Today: ${word.toLowerCase()}, 30 L of 100 L reserved`);
    expect(text(`[data-cell="blue/${TODAY}"]`)).toContain(word);
    expect(text(".ui-avail-week")).toContain("0 L left of 100 L");
    expect(panel()).toContain(why);
    // Neither do litres that are typed, or typed for a day without any.
    for (const date of [TODAY, "2099-08-13"]) {
      await choose(date);
      await type("Capacity", "140");
      expect(panel()).toContain("Left to sell0 L");
      await press("Discard");
    }
  });

  it.each(states)("says so on a phone on a day of %s", async (_label, word, state, why) => {
    phone = true;
    harvests = [{ ...harvest, ...state }];
    rows = [day()];
    await open();
    expect(text(".ui-avail-berries")).toContain(`Blueberry${word}30 L reserved of 100 L`);
    await act(async () => container.querySelector<HTMLButtonElement>(".ui-avail-berries button")!.click());
    expect(dialog()).toContain(why);
    expect(dialog()).toContain("Left to sell0 L");
  });

  it.each([["the harvest is resumed", 0], ["the harvest starts", 2]])("says that closing or reopening a day counts when %s", async (resumes, state) => {
    harvests = [{ ...harvest, ...states[state][2] }];
    rows = [day()];
    await open();
    await press("Close this day to customers");
    expect(dialog()).toContain(`it stays closed when ${resumes}`);
    await press("Close the day");
    expect(text()).toContain("Today is closed for blueberry");
    expect(text()).not.toContain("Sales did not change");
    expect(cellText(TODAY)).toBe("Blueberry, Today: closed, 30 L of 100 L reserved");

    await open("reopen=1");
    expect(dialog()).toContain(`Customers still cannot reserve until ${resumes}. The day has 70 L free.`);
    await press("Reopen the day");
    expect(text()).toContain(`Today is open again for blueberry. Customers cannot order until ${resumes}`);
  });

  it.each([
    ["an archived berry", () => { active = false; }, "This berry is archived, so customers cannot order it. A change here does not open or close sales."],
    ["a harvest archived while paused", () => { harvests = [{ ...harvest, status: "PAUSED", archivedAt: "2099-08-01", effectiveStatus: "ARCHIVED", pause: "ASSIGNMENT_NOT_ACTIVE" }]; }, "The harvest or season of this day is paused and archived, so customers cannot order from it."],
    ["a season archived while paused", () => { harvests = [{ ...harvest, effectiveStatus: "ARCHIVED", pause: "SEASON_NOT_ACTIVE" }]; }, "The harvest or season of this day is paused and archived, so customers cannot order from it."],
  ])("says before the season switch why a day of %s never sells", async (_label, set, why) => {
    enforced = false;
    set();
    rows = [day()];
    await open();
    expect(cellText(TODAY)).toBe("Blueberry, Today: closed, 30 L of 30 L reserved");
    for (const date of [TODAY, "2099-08-13"]) {
      await choose(date);
      await type("Capacity", "140");
      expect(panel()).toContain(why);
      expect(panel()).toContain("Left to sell0 L");
      await press("Discard");
    }
  });

  it("does not hold sales back for a harvest that has not started before shared seasons decide", async () => {
    enforced = false;
    harvests = [{ ...harvest, status: "UPCOMING", effectiveStatus: "UPCOMING" }];
    rows = [row(TODAY, { seasonId: "h1" })];
    await open();
    expect(cellText(TODAY)).toBe("Blueberry, Today: 70 L left, 30 L of 100 L reserved");
    await choose("2099-08-13");
    await type("Capacity", "140");
    expect(panel()).toContain("Left to sell140 L");
  });
});

describe("days with litres that the server never changes (#1236)", () => {
  const later = { ...harvest, id: "h2", startDate: "2099-09-10", endDate: "2099-09-20", effectiveStatus: "UPCOMING" };
  const completed = "The harvest of this day is completed. Reopen it in Seasons to change this day.";
  const controls = ["5 litres more", "Close this day to customers", "Take orders after the daily cutoff", "Close the day", "Reopen the day", "Done"];
  const shownControls = () => controls.filter((label) => control(label));

  it.each([
    ["a completed harvest", { effectiveStatus: "COMPLETED", status: "COMPLETED" }, completed],
    ["a completed season", { effectiveStatus: "COMPLETED", status: "ACTIVE" }, "The season of this day is completed. Reopen it in Seasons to change this day."],
    ["an archived harvest", { effectiveStatus: "ARCHIVED", archivedAt: "2099-08-01" }, "The harvest of this day is archived. Its days can no longer change."],
    ["an archived season", { effectiveStatus: "ARCHIVED" }, "The season of this day is archived. Its days can no longer change."],
    ["a harvest without a season", { effectiveStatus: "NO_SEASON" }, "The harvest of this day is not in a season. Its days cannot be changed."],
  ])("only shows the numbers of a day in %s once shared seasons decide", async (_label, state, why) => {
    enforced = true;
    harvests = [{ ...harvest, ...state }];
    rows = [row(TODAY, { seasonId: "h1", capacityMl: 90_000 }, null, false)];
    await open();
    expect(cellText(TODAY)).toBe("Blueberry, Today: closed, 30 L of 30 L reserved");
    expect(text(".ui-avail-week")).toContain("0 L left of 30 L");
    expect(panel()).toContain(why);
    expect(panel()).toContain("Capacity90 L");
    expect(panel()).toContain("Left to sell0 L");
    expect(shownControls()).toEqual([]);
    expect(control("See the orders")).toBeDefined();
    // The same day without litres takes none.
    await choose("2099-08-13");
    expect(panel()).toContain(why);
    expect(shownControls()).toEqual([]);
  });

  it("opens the next harvest that takes litres", async () => {
    enforced = true;
    harvests = [{ ...harvest, effectiveStatus: "COMPLETED", status: "COMPLETED" }, later];
    await open();
    expect(panel()).toContain(`${completed} The next one starts on Thursday 10 September.`);
    await press("Go to 10 September");
    expect(shownControls()).toEqual(["5 litres more"]);
  });

  it.each(["UPCOMING", "PAUSED"])("still changes a day of a harvest that is %s", async (effectiveStatus) => {
    enforced = true;
    harvests = [{ ...harvest, effectiveStatus }];
    rows = [row(TODAY, { seasonId: "h1" }, null, false)];
    await open();
    expect(shownControls()).toEqual(["5 litres more", "Close this day to customers", "Take orders after the daily cutoff"]);
  });

  it.each([
    ["before", ["2099-08-14", "2099-08-31"], "Sales start on Friday 14 August. This day can be changed only within the sale dates, 14 Aug – 31 Aug.", true],
    ["after", ["2099-07-01", "2099-08-10"], "Sales ended on Monday 10 August. This day can be changed only within the sale dates, 1 Jul – 10 Aug.", false],
  ])("only shows the numbers of a day %s the sale dates", async (_label, dates, why, opens) => {
    saleDates = dates as [string, string];
    rows = [row(TODAY, {}, null, false)];
    await open();
    expect(cellText(TODAY)).toBe("Blueberry, Today: closed, 30 L of 30 L reserved");
    expect(panel()).toContain(why);
    expect(panel()).toContain("Capacity100 L");
    expect(panel()).toContain("Left to sell0 L");
    expect(shownControls()).toEqual([]);
    expect(control("Go to 14 August") !== undefined).toBe(opens);
  });

  it("only shows the numbers of an old day outside the berry's own dates once shared seasons decide", async () => {
    enforced = true;
    saleDates = ["2099-07-01", "2099-07-31"];
    await open();
    expect(panel()).toContain("No harvest covers this day. Litres can be set only for days of a harvest.");
    expect(panel()).not.toContain("A change here");
    // Nothing is left of the part with the close box, so its line goes too.
    expect(container.querySelector(".ui-avail-checks")).toBeNull();
    expect(shownControls()).toEqual([]);
  });

  it.each([["computer", false], ["phone", true]])("does not ask to reopen it on a %s, also not from a link", async (_label, small) => {
    phone = small;
    saleDates = ["2099-08-14", "2099-08-31"];
    Object.assign(find("blue", TODAY)!, closed);
    await open("reopen=1");
    expect(dialog()).toBe("");
    if (small) await act(async () => container.querySelector<HTMLButtonElement>(".ui-avail-berries button")!.click());
    expect(small ? dialog() : panel()).toContain("Closed: Unsafe weather");
    expect(shownControls()).toEqual([]);
  });

  it.each([["Go to 17 August", "2099-08-17"], ["Next week", "2099-08-17"]])("does not ask to reopen the closed day that “%s” opens", async (button, date) => {
    saleDates = [date, "2099-08-31"];
    Object.assign(find("blue", TODAY)!, closed);
    rows.push(row(date, closed));
    await open("reopen=1");
    await press(button);
    expect(panel()).toContain("Mon 17 August");
    expect(control("Close this day to customers")).toBeDefined();
    expect(dialog()).toBe("");
  });
});

describe("without berries", () => {
  it("offers Products to a person who may open it, and no plan without anything to plan", async () => {
    await open("", everything, []);
    expect(text()).toContain("No berries yet");
    expect(control("Open products")?.getAttribute("href")).toBe("/admin/products");
    expect(control("Plan capacity")).toBeUndefined();
    await open("", { ...everything, canReadProducts: false }, []);
    expect(text()).toContain("No berries yet");
    expect(text()).not.toContain("Add a product");
    expect(control("Open products")).toBeUndefined();
  });
});

describe("what a person may do", () => {
  const nothing = { canManage: false, canClose: false, canOverrideCutoff: false, canReadOrders: false, canReadProducts: false, canReadWaitingList: false };
  it.each([["computer", false], ["phone", true]])("says on a %s that capacity can only be looked at, and which permission changes it", async (_name, small) => {
    phone = small;
    const notice = "You can look, but not change capacity. Ask an admin for the permission “Edit capacity and dates”.";
    await open("", nothing);
    expect(text()).toContain(notice);
    await open("", { ...nothing, canClose: true });
    expect(text()).toContain(notice);
    await open("");
    expect(text()).not.toContain("You can look");
  });
  it("lets staff close a day but not plan litres", async () => {
    await open("plan=1", { ...nothing, canClose: true });
    expect(dialog()).toBe("");
    expect([control("Plan capacity"), control("5 litres more"), control("See the orders")]).toEqual([undefined, undefined, undefined]);
    expect(panel()).toContain("Capacity100 L");
    expect(control("Close this day to customers")).toBeDefined();
  });
  it("only shows the numbers to a person who may only read", async () => {
    await open("startDate=2099-08-13&reopen=1", nothing);
    expect(dialog()).toBe("");
    expect(container.querySelectorAll(".ui-avail-panel :is(input, button, a)")).toHaveLength(0);
    expect(panel()).toContain("Closed: Unsafe weather");
  });
});

describe("planning many days", () => {
  it("starts with the berry and the rest of the week, shows what changes, and saves what was checked", async () => {
    await open();
    await press("Plan capacity");
    expect(address()).toEqual({ plan: "1" });
    await type("Litres a day", "60");
    await press("See what changes");
    expect(dialog()).toContain("Check the plan5 days for 1 berry, 60 L a day");
    expect(dialog()).toContain("3 days already have a plan.");
    expect(dialog()).toContain("2 other daysNew, 60 L");
    expect(saves()).toEqual([]);
    await press("Apply plan");
    expect(saves()[0].body.plans).toMatchObject([{ productId: "blue", dates: ["12", "13", "14", "15", "16"].map((day) => `2099-08-${day}`), capacityMl: 60_000, expectedRows: [{ version: 4 }, { version: 4 }, { version: 4 }, { version: null }, { version: null }] }]);
    expect(address()).toEqual({});
    expect(text()).toContain("Plan applied to 5 days");
    expect(cellText("2099-08-16")).toContain("60 L left");
  });

  it("asks at every step before the plan is lost, and closes at once when nothing was changed (#1110)", async () => {
    await open("plan=1");
    await press("Close");
    expect(address()).toEqual({});
    await open("plan=1");
    await type("Litres a day", "60");
    await press("See what changes");
    await press("Close");
    await press("Stay here");
    expect(dialog()).toContain("Check the plan");
    await press("Change the plan");
    await press("Cancel");
    await press("Stay here");
    expect(address()).toEqual({ plan: "1" });
    await press("Cancel");
    await press("Leave and lose it");
    expect(address()).toEqual({});
    expect(saves()).toEqual([]);
  });

  it("keeps the reserved litres on a day that has more than the plan", async () => {
    await open("plan=1");
    await type("Litres a day", "25");
    Object.assign(find("blue", "2099-08-14")!, { reservedMl: 20_000 });
    await press("See what changes");
    expect(dialog()).toContain("1 day cannot be saved. Blueberry on Wed 12 already has 30 L reserved, so 25 L is too low.");
    expect(control("Apply plan")).toHaveProperty("disabled", true);
    await press("Use 30 L on Wed 12");
    await press("Apply plan");
    expect(saves()[0].body.plans).toMatchObject([{ capacityMl: 25_000, capacityOverrides: [{ date: TODAY, capacityMl: 30_000 }] }]);
  });

  it("names the days without a harvest as a range, and can leave them out", async () => {
    planEntry = (date) => date > "2099-08-14" ? { block: "OUTSIDE_WINDOW", canApply: false } : {};
    await open("plan=1");
    await type("Litres a day", "60");
    await press("See what changes");
    expect(dialog()).toContain("2 days cannot be planned. Blueberry 15 Aug – 16 Aug: outside the harvest.");
    expect(dialog()).toContain("Blueberry2 daysoutside the harvestBlueberry2 other days100 L to 60 L");
    await press("Leave out these 2 days");
    await press("Apply plan");
    expect(saves()[0].body.plans![0].dates).toEqual(["2099-08-12", "2099-08-13", "2099-08-14"]);
  });

  it.each([[48_000, true], [60_000, false]])("warns only when orders outside the harvest leave less than the plan offers (#703): %i", async (remainingMl, warns) => {
    planEntry = (date) => ({ legacyReservation: date === "2099-08-15" ? { capacityMl: 72_000, reservedMl: 12_000, remainingMl } : null });
    await open("plan=1");
    await type("Litres a day", "60");
    await press("See what changes");
    expect(dialog().includes("may sell the same berries twice")).toBe(warns);
    expect(dialog()).toContain("12 L reserved outside the harvest");
    expect(control("Apply plan")).toHaveProperty("disabled", false);
  });

  it("saves nothing over a newer change, and checks again", async () => {
    await open("plan=1");
    await type("Litres a day", "60");
    await press("See what changes");
    refusals = [refuse("STALE_VERSION", "Availability changed"), new TypeError("Failed to fetch")];
    await press("Apply plan");
    expect(dialog()).toContain("The plan was not applied");
    find("blue", TODAY)!.version = 8;
    await press("Check again");
    await press("Apply plan");
    expect(saves()[1].body.plans![0].expectedRows![0].version).toBe(8);
    expect(dialog()).toContain("The plan may have been applied");
  });

  it("offers the rest of the harvest, and refuses days outside the sale dates before asking the server", async () => {
    harvests = [harvest];
    await open("plan=1");
    await type("Litres a day", "60");
    await press("Whole harvest, 12 Aug – 31 Aug");
    await type("To", "2099-09-01");
    await press("See what changes");
    expect(dialog()).toContain("Blueberry is sold 1 Aug – 31 Aug. Choose days inside these dates.");
    expect(writes).toEqual([]);
  });
});

describe("on a phone", () => {
  beforeEach(() => { phone = true; });

  it("opens a berry's day from the bottom, and saves or closes it there", async () => {
    await open();
    expect(text(".ui-avail-berries")).toContain("Blueberry70 L left30 L reserved of 100 L");
    await act(async () => container.querySelector<HTMLButtonElement>(".ui-avail-berries button")!.click());
    expect(dialog()).toContain("Blueberry, today30 L already reserved");
    await type("Litres you can sell", "110");
    await press("Save");
    expect(saves()[0].body).toMatchObject({ capacityMl: 110_000 });
    expect(dialog()).toBe("");
    await act(async () => container.querySelector<HTMLButtonElement>(".ui-avail-berries button")!.click());
    await press("Close the day");
    expect(dialog()).toContain("Close blueberry today?");
    await press("Close the day");
    expect(saves()[1].body).toMatchObject({ manualSoldOut: true, soldOutReason: "Unsafe weather" });
    expect(text(".ui-avail-berries")).toContain("BlueberryClosed");
  });

  it("saves a press with the day still open, and is done at once (#1166)", async () => {
    saveMs = 100;
    await open();
    const day = () => act(async () => container.querySelector<HTMLButtonElement>(".ui-avail-berries button")!.click());
    await day();
    await press("5 litres less");
    await settle(100);
    expect(dialog()).toContain("Saved");
    expect(dialog()).toContain("Left to sell65 L");
    await press("5 litres less");
    // Not even a press that is being saved holds the person.
    await press("Done");
    expect(dialog()).toBe("");
    await settle(100);
    expect(saves().map(({ body }) => body.capacityMl)).toEqual([95_000, 90_000]);
    expect(text(".ui-avail-berries")).toContain("Blueberry60 L left30 L reserved of 90 L");
    await day();
    await type("Litres you can sell", "120");
    expect(control("Done")).toBeUndefined();
    expect(control("Save")).toBeDefined();
  });

  it("asks before typed litres or another reason are lost (#1110)", async () => {
    await open();
    const day = () => act(async () => container.querySelector<HTMLButtonElement>(".ui-avail-berries button")!.click());
    await day();
    await type("Litres you can sell", "110");
    await press("Close");
    await press("Stay here");
    expect(dialog()).toContain("Blueberry, today");
    await press("Close");
    await press("Leave and lose it");
    expect(dialog()).toBe("");
    await day();
    await press("Close the day");
    const reason = container.querySelector<HTMLSelectElement>("[role=dialog] select")!;
    await act(async () => { reason.selectedIndex = 1; reason.dispatchEvent(new Event("change", { bubbles: true })); });
    await press("Keep open");
    await press("Leave and lose it");
    expect(dialog()).toContain("Blueberry, today30 L already reserved");
    await press("Close");
    expect(dialog()).toBe("");
    expect(saves()).toEqual([]);
  });

  it("checks a plan while it is written, and gives the way out in the note", async () => {
    await open("plan=1");
    await type("Litres a day", "25");
    await settle(400);
    find("blue", "2099-08-14")!.reservedMl = 0;
    await type("Litres a day", "29");
    await settle(400);
    expect(text()).toContain("Today already has 30 L reserved. Choose 30 L or more, or start from tomorrow.");
    await press("Use 30 L today");
    await settle(400);
    await press("Apply to 5 days");
    expect(saves()[0].body.plans).toMatchObject([{ capacityMl: 29_000, capacityOverrides: [{ date: TODAY, capacityMl: 30_000 }] }]);
  });
});

describe("the days of a plan", () => {
  it("stops at one day more than a plan can have, and at the last supported date", () => {
    expect(planDays("2099-01-01", "2100-01-01", WEEKDAYS)).toHaveLength(366);
    expect(planLimitError(1, 366)).toBeNull();
    expect(planLimitError(1, planDays("2000-01-01", "9999-12-31", WEEKDAYS).length)).toContain("at most 366 days");
    expect(planDays("9999-12-30", "9999-12-31", WEEKDAYS)).toEqual(["9999-12-30", "9999-12-31"]);
    expect(planDays("2099-08-10", "2099-08-23", [6, 0])).toEqual(["2099-08-15", "2099-08-16", "2099-08-22", "2099-08-23"]);
  });
  it.each([["2099-02-30", "2099-03-01"], ["", "2099-03-01"], ["2099-03-02", "2099-03-01"], ["10000-01-01", "10000-01-02"]])("has none from '%s' to '%s'", (from, to) => {
    expect(planDays(from, to, WEEKDAYS)).toEqual([]);
  });
  it("counts today and the last day as part of the harvest", () => {
    expect(remainingHarvest(harvest, "2099-08-31")).toEqual({ startDate: "2099-08-31", endDate: "2099-08-31" });
    expect(remainingHarvest(harvest, "2099-09-01")).toBeNull();
  });
  it("starts a new range at another reason or a free day, not at a day the plan skips", () => {
    expect(groupBlockedDates([{ date: "2027-01-01", block: "A" }, { date: "2027-01-04", block: "A" }, { date: "2027-01-05", block: "B" }, { date: "2027-01-06" }, { date: "2027-01-07", block: "B" }])).toEqual([
      { startDate: "2027-01-01", endDate: "2027-01-04", block: "A" }, { startDate: "2027-01-05", endDate: "2027-01-05", block: "B" }, { startDate: "2027-01-07", endDate: "2027-01-07", block: "B" },
    ]);
  });
  it("reads litres as staff write them, exactly", () => {
    expect(["120", "2,5", "0.125", "1 200 L", "", "-5", "1,2345", "abc"].map(parseLitres)).toEqual([120_000, 2_500, 125, 1_200_000, null, null, null, null]);
  });
});
