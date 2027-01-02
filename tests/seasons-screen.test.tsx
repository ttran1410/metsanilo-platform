// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Like Next, useSearchParams follows pushState and Back.
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const listeners = new Set<() => void>();
  for (const name of ["pushState", "replaceState"] as const) {
    const original = window.history[name].bind(window.history);
    window.history[name] = (...args) => { original(...args); listeners.forEach((notify) => notify()); };
  }
  const subscribe = (notify: () => void) => { listeners.add(notify); window.addEventListener("popstate", notify); return () => { listeners.delete(notify); window.removeEventListener("popstate", notify); }; };
  return { useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)) };
});

import { availabilityHref, nextYear, ordersHref, seasonMonths, suggestHarvestDates, targetProgress, type SeasonAssignment, type SeasonListItem, type SeasonTotals, type SharedSeason } from "@/app/admin/seasons/season-model";
import type { SeasonAccess } from "@/app/admin/seasons/season-panel";
import { SeasonsWorkspace } from "@/app/admin/seasons/seasons-workspace";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { calendar, chosenIn, dayIn, pressDays, saidIn } from "./admin-calendar-helpers";
import { shownText } from "./shown-text";

type Sent = { path: string; method: string; body: Record<string, unknown> | undefined };
type Answer = { status?: number; body: unknown };

let container: HTMLDivElement;
let root: Root;
let phone: boolean;
let sent: Sent[];
let list: SeasonListItem[];
let shown: { season: SharedSeason; assignments: SeasonAssignment[]; peopleWaiting?: number | null };
let options: object[];
/** Answers instead of the server while it returns something. */
let instead: (request: Sent) => Answer | Promise<Answer> | undefined;

const summer: SharedSeason = { id: "s1", nameFi: "Kesä 2027", nameEn: "Summer 2027", startDate: "2027-06-01", endDate: "2027-08-31", status: "ACTIVE", notes: null, version: 4, archivedAt: null };
const idle = { hasUnfinishedOrders: false, hasSales: false, hasOrders: false, orderCount: 0, plannedDays: 0, orderDays: null };
const everything: SeasonAccess = { canManage: true, canPlanCapacity: true, canLinkOrders: false, moduleAccess: {} };
const berry = (id: string, values: Partial<SeasonAssignment> = {}): SeasonAssignment => ({ id: `a-${id}`, productId: id, product: { id, nameFi: `${id}-fi`, nameEn: id, color: null }, startDate: "2027-07-01", endDate: "2027-07-31", status: "ACTIVE", effectiveStatus: "ACTIVE", sale: { state: "ON_SALE", missing: [] }, salePeriods: [], closedDays: [], targetVolumeMl: null, notes: null, version: 2, archivedAt: null, usage: idle, ...values });
const upcoming = (id: string, missing: SeasonAssignment["sale"]["missing"] = []) => berry(id, { status: "UPCOMING", effectiveStatus: "UPCOMING", sale: { state: "SEASON_NOT_STARTED", missing: ["SEASON_NOT_STARTED", "HARVEST_NOT_STARTED", ...missing] } });
const paused = (id: string, values: Partial<SeasonAssignment> = {}) => berry(id, { status: "PAUSED", effectiveStatus: "PAUSED", sale: { state: "HARVEST_PAUSED", missing: ["HARVEST_PAUSED"] }, ...values });
const listed = (id: string, values: Partial<SeasonListItem> = {}): SeasonListItem => ({ ...summer, id, nameFi: `${id}-fi`, nameEn: id, productCount: 3, pausedCount: 0, progress: null, ...values });

/** The totals the server sends for these harvests. */
function totalsOf(assignments: SeasonAssignment[]): SeasonTotals {
  const targeted = assignments.filter((row) => row.targetVolumeMl !== null);
  const add = (rows: SeasonAssignment[], value: (row: SeasonAssignment) => number | null | undefined) => rows.reduce((sum, row) => sum + (value(row) ?? 0), 0);
  return {
    harvestCount: assignments.length, targetCount: targeted.length, targetVolumeMl: add(targeted, (row) => row.targetVolumeMl), reservedVolumeMl: add(assignments, (row) => row.reservedVolumeMl),
    orderMetrics: assignments.some((row) => row.orderMetrics) ? {
      orderCount: add(assignments, (row) => row.orderMetrics?.orderCount), orderedVolumeMl: add(assignments, (row) => row.orderMetrics?.orderedVolumeMl),
      fulfilledVolumeMl: add(assignments, (row) => row.orderMetrics?.fulfilledVolumeMl), fulfilledTowardsTargetMl: add(targeted, (row) => row.orderMetrics?.fulfilledVolumeMl),
    } : null,
  };
}
async function server(path: RequestInfo | URL, init?: RequestInit) {
  const request: Sent = { path: String(path), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined };
  sent.push(request);
  const { status = 200, body } = await instead(request) ?? (request.method !== "GET" ? { body: { data: {} } }
    : request.path === "/api/admin/seasons" ? { body: { data: list } }
      : request.path.endsWith("/count") ? { body: { data: { waiting: 120 } } }
        : request.path.split("?")[0].endsWith("/product-options") ? { body: { data: options } }
          : { body: { data: { ...shown, season: { ...shown.season, id: request.path.split("/").at(-1)! }, totals: totalsOf(shown.assignments) } } });
  return Response.json(body, { status });
}

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(5); });
async function open({ query = "", access = {}, enforced = true, today = "2027-05-01" }: { query?: string; access?: Partial<SeasonAccess>; enforced?: boolean; today?: string } = {}) {
  await act(async () => root.unmount());
  root = createRoot(container);
  window.history.replaceState(null, "", `/admin/seasons${query}`);
  await act(async () => root.render(createElement("div", null, createElement("div", { id: "ui-header-actions" }), createElement(SeasonsWorkspace, { access: { ...everything, ...access }, enforced, today }), createElement(AdminToastRegion))));
  await settle();
}
/** Opens one season with these berries. */
async function openSeason(assignments: SeasonAssignment[], { season = {}, peopleWaiting = null, ...page }: { season?: Partial<SharedSeason>; peopleWaiting?: number | null } & Parameters<typeof open>[0] = {}) {
  shown = { season: { ...summer, ...season }, assignments, peopleWaiting };
  list = [{ ...shown.season, productCount: assignments.length, pausedCount: 0, progress: null }];
  await open(page);
}

const text = (selector = "body") => shownText(document.querySelector(selector) ?? document.createElement("p")) ?? "";
const dialog = () => document.querySelector<HTMLElement>("[role=dialog], [role=alertdialog]");
const dialogText = () => shownText(dialog()!)!;
const toast = () => text(".ui-toast-region");
const nameOf = (item: Element) => item.getAttribute("aria-label") ?? shownText(item);
const buttons = (scope: ParentNode | null) => [...scope?.querySelectorAll("button") ?? []].map(nameOf);
const menuItems = () => [...document.querySelectorAll<HTMLElement>("[role=menu] [role=menuitem], [role=menu] [role=separator]")];
const writes = () => sent.filter((request) => request.method !== "GET");
const reads = (path: string) => sent.filter((request) => request.method === "GET" && request.path === path).length;
/** The last one with this name, so a dialog's button comes before the page's own. */
async function press(name: string) {
  const found = [...document.querySelectorAll<HTMLElement>("button, a, [role=menuitem]")].findLast((item) => nameOf(item) === name);
  expect(found, name).toBeDefined();
  await act(async () => found!.click());
  await settle();
}
async function pick(name: string, label: string) { await press(`More actions for ${name}`); await press(label); }
/** What a More menu offers; the line before the destructive ones shows as a dash. */
async function offered(name: string) {
  await press(`More actions for ${name}`);
  const items = menuItems().map((item) => item.getAttribute("role") === "separator" ? "—" : shownText(item));
  await press(`More actions for ${name}`);
  return items;
}
const seasonActions = () => buttons(document.querySelector("[aria-label='Season actions']"));
function field(label: string, scope: ParentNode = dialog()!) {
  const found = [...scope.querySelectorAll("label")].find((item) => shownText(item)!.startsWith(label));
  const input = found?.htmlFor ? document.getElementById(found.htmlFor) : found?.querySelector<HTMLElement>("input, select");
  expect(input, label).toBeTruthy();
  return input as HTMLInputElement;
}
const errorOf = (input: HTMLElement) => input.matches('[aria-invalid="true"], [data-invalid]') ? (input.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").find((message) => message !== "") : undefined;
async function type(input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}
/** The day of a calendar that Tab stops at; it carries what is wrong with the days. */
const dayStop = (label: string) => calendar(label).querySelector<HTMLElement>('[data-day][tabindex="0"]')!;
const SEASON_DAYS = "First and last day of the season";
const HARVEST_DAYS = "First and last harvest day";
const tick = (label: string) => act(async () => field(label).click());
async function submit() {
  await act(async () => { dialog()!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await settle();
}
/** The form on top of another one. */
async function submitTop() {
  await act(async () => { [...document.querySelectorAll("[role=dialog] form")].at(-1)!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await settle();
}
const refuse = (code: string, more: object = {}, status = 409) => (request: Sent) => request.method === "GET" ? undefined : { status, body: { code, message: "Refused", ...more } };

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  window.localStorage.clear();
  phone = false; sent = []; list = []; options = []; shown = { season: summer, assignments: [] }; instead = () => undefined;
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: phone, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
  vi.spyOn(globalThis, "fetch").mockImplementation(server as typeof fetch);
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

describe("the list of seasons", () => {
  const rows = () => [...document.querySelectorAll<HTMLElement>("nav[aria-label=Seasons] a")];
  const names = () => rows().map((row) => row.querySelector("strong")!.textContent);
  const row = (name: string) => shownText(rows()[names().indexOf(name)])!;
  const current = () => rows().filter((item) => item.getAttribute("aria-current") === "true").map((item) => item.querySelector("strong")!.textContent);

  it("shows a failed load as a failure, never as no seasons, and recovers", async () => {
    instead = () => ({ status: 500, body: { correlationId: "seasons-7f3a" } });
    await open({ access: { canManage: false } });
    expect(text()).toContain("Seasons did not load");
    expect(text()).not.toMatch(/HTTP|500/);
    expect(text()).toContain("Copy support ID");
    expect(text()).not.toContain("No seasons yet");
    instead = () => undefined;
    await press("Try again");
    expect(text()).toContain("No seasons yet");
    expect(buttons(document)).not.toContain("New season");
  });

  it("opens the season of today, else the next one, else the newest, and the one in the address before all", async () => {
    // The server sends the newest first.
    const three = [listed("late", { startDate: "2028-06-01", endDate: "2028-08-31" }), listed("next", { startDate: "2027-06-01" }), listed("past", { startDate: "2026-06-01", endDate: "2026-08-31" })];
    const opened: string[][] = [];
    for (const [query, today, seasons] of [["", "2027-07-01", three], ["", "2027-05-01", three], ["", "2027-05-01", [three[2]]], ["?open=late", "2027-07-01", three]] as const) {
      list = [...seasons];
      await open({ query, today });
      opened.push(current() as string[]);
    }
    expect(opened).toEqual([["next"], ["next"], ["past"], ["late"]]);
    expect(sent.at(-1)!.path).toBe("/api/admin/seasons/late");
  });

  it("keeps the chosen season in the address, and follows it", async () => {
    list = [listed("b", { startDate: "2028-06-01", endDate: "2028-08-31" }), listed("a")];
    await open();
    expect(current()).toEqual(["a"]);
    await act(async () => rows()[0].click());
    await settle();
    expect(window.location.search).toBe("?open=b");
    expect(current()).toEqual(["b"]);
    expect(sent.at(-1)!.path).toBe("/api/admin/seasons/b");
    await act(async () => { window.history.replaceState(null, "", "/admin/seasons"); });
    await settle();
    expect(current()).toEqual(["a"]);
  });

  it("shows archived seasons only when asked, or when one is open", async () => {
    list = [listed("a"), listed("old", { archivedAt: "2027-01-01" }), listed("older", { archivedAt: "2026-01-01" })];
    await open();
    expect(names()).toEqual(["a"]);
    await press("Show 2 archived");
    expect(names()).toEqual(["a", "old", "older"]);
    await press("Hide archived");
    expect(names()).toEqual(["a"]);
    await open({ query: "?open=old" });
    expect(names()).toEqual(["a", "old"]);
    expect(buttons(document)).toContain("Show 1 archived");
  });

  it("brings the open season into view in a long list, and leaves the rows still when it is in view (#1070)", async () => {
    list = Array.from({ length: 100 }, (_, index) => listed(`y${index}`, index === 1 ? { archivedAt: "2099-12-01T10:00:00.000Z" } : {}));
    // 80 px rows in a list of 800 px.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const rows = document.querySelector<HTMLElement>("nav[aria-label=Seasons] ul");
      const place = [...rows?.querySelectorAll("a") ?? []].indexOf(this as HTMLAnchorElement);
      return place < 0 ? new DOMRect(0, 0, 280, 800) : new DOMRect(0, place * 80 - rows!.scrollTop, 280, 80);
    });
    const scrolled = () => document.querySelector("nav[aria-label=Seasons] ul")!.scrollTop;

    await open({ query: "?open=y50" });
    expect(scrolled()).toBe(49 * 80 + 40 - 400);
    await press("Show 1 archived");
    expect(scrolled()).toBe(49 * 80 + 40 - 400);
    await act(async () => document.querySelector<HTMLElement>("nav a[href$='open=y52']")!.click());
    await settle();
    expect(scrolled()).toBe(49 * 80 + 40 - 400);
    await act(async () => { window.history.pushState(null, "", "/admin/seasons?open=y10"); });
    await settle();
    expect(scrolled()).toBe(10 * 80 + 40 - 400);
  });

  it("on a phone keeps the open season in view when the font arrives late, unless someone scrolled meanwhile (#1070)", async () => {
    phone = true;
    list = Array.from({ length: 100 }, (_, index) => listed(`y${index}`));
    let width = 195;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const nav = document.querySelector<HTMLElement>("nav[aria-label=Seasons]");
      const place = [...nav?.querySelectorAll("a") ?? []].indexOf(this as HTMLAnchorElement);
      return place < 0 ? new DOMRect(0, 0, 390, 64) : new DOMRect(place * width - nav!.scrollLeft, 10, width, 44);
    });
    const nav = () => document.querySelector("nav[aria-label=Seasons]")!;
    const centred = () => 60 * width + width / 2 - 195;
    let arrive = () => {};
    const waitForFont = () => { width = 195; Object.defineProperty(document, "fonts", { configurable: true, value: { status: "loading", ready: new Promise<void>((resolve) => { arrive = resolve; }) } }); };
    const fontArrives = () => act(async () => { width = 202; arrive(); });
    try {
      waitForFont();
      await open({ query: "?open=y60" });
      expect(nav().scrollLeft).toBe(centred());
      await fontArrives();
      expect(nav().scrollLeft).toBe(centred());

      waitForFont();
      await open({ query: "?open=y60" });
      nav().scrollLeft = 50;
      await fontArrives();
      expect(nav().scrollLeft).toBe(50);
    } finally { Reflect.deleteProperty(document, "fonts"); }
  });

  it("brings a new season into view once the list has it (#1070)", async () => {
    list = [listed("first")];
    await open({ enforced: false });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return this.tagName === "A" ? new DOMRect(0, 2000, 280, 80) : new DOMRect(0, 0, 280, 800); });
    // A phone hides the inner part, so it reads "New" (#1117).
    expect(document.querySelector(".ui-header-new > span > span")?.textContent).toBe(" season");
    await press("New season");
    for (const [label, value] of [["Name in Finnish", "Uusi"], ["Name in English", "New"]]) await type(field(label), value);
    await pressDays(SEASON_DAYS, "2028-06-01", "2028-08-31");
    instead = (request) => { if (request.method !== "POST") return undefined; list = [listed("first"), listed("new")]; return { body: { data: { ...summer, id: "new" } } }; };
    await submit();
    expect(toast()).toMatch(/ created\. It is not on sale yet\.$/);
    expect(current()).toEqual(["new"]);
    expect(document.querySelector("nav[aria-label=Seasons] ul")!.scrollTop).toBe(2000 + 40 - 400);
  });

  it("brings a season the guided setup saved into view once the list has it (#1070, #830)", async () => {
    list = [listed("first")];
    await open();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return this.tagName === "A" ? new DOMRect(0, 2000, 280, 80) : new DOMRect(0, 0, 280, 800); });
    await press("New season");
    await act(async () => field("Start empty").click());
    for (const [label, value] of [["Name in Finnish", "Uusi"], ["Name in English", "New"]]) await type(field(label), value);
    await pressDays(SEASON_DAYS, "2028-06-01", "2028-08-31");
    await submit();
    await submit();
    instead = (request) => { if (request.method !== "POST") return undefined; list = [listed("first"), listed("new")]; return { status: 201, body: { data: { ...summer, id: "new", status: "UPCOMING", version: 1, assignments: [] } } }; };
    await press("Save for later");
    expect(current()).toEqual(["new"]);
    expect(document.querySelector("nav[aria-label=Seasons] ul")!.scrollTop).toBe(2000 + 40 - 400);
  });

  it("says that a season ended only after its last day, until someone completes it (#828)", async () => {
    list = [listed("yesterday", { endDate: "2027-06-30" }), listed("today", { endDate: "2027-07-01" }), listed("upcoming", { endDate: "2027-06-30", status: "UPCOMING" }), listed("done", { endDate: "2027-06-30", status: "COMPLETED" })];
    await open({ today: "2027-07-01" });
    expect(names().map((name) => rows()[names().indexOf(name)].querySelector(".ui-badge")!.textContent)).toEqual(["Ended 30 Jun", "Active", "Ended 30 Jun", "Completed"]);
  });

  it("shows berries and progress, and nothing it was not sent (#790)", async () => {
    const progress = (targetCount: number, targetVolumeMl: number, fulfilledTowardsTargetMl: number) => ({ progress: { targetCount, targetVolumeMl, fulfilledTowardsTargetMl } });
    list = [listed("some", { ...progress(2, 10_000, 12_000), pausedCount: 1 }), listed("short", { ...progress(3, 10_000, 9_999), productCount: 1 }), listed("none", progress(0, 0, 0)), listed("hidden"), listed("empty", { productCount: 0 })];
    await open();
    expect(row("some")).toContain("3 berries, 1 paused · 120% of 10 L");
    expect(row("short")).toContain("1 berry · 99% of 10 L");
    for (const name of ["none", "hidden", "empty"]) expect(row(name)).not.toMatch(/·|%/);
    expect(row("empty")).toContain("No berries yet");
  });

  it("counts the waiting orders only for staff who may review them, and leaves the number out when it is unknown (#828)", async () => {
    const review = () => document.querySelector("a[href='/admin/seasons/reconciliation']")?.textContent;
    list = [listed("a")];
    await open({ access: { canLinkOrders: true } });
    expect(review()).toBe("Review 120 orders");
    instead = (request) => request.path.endsWith("/count") ? { status: 500, body: {} } : undefined;
    await open({ access: { canLinkOrders: true } });
    expect(review()).toBe("Review orders");
    expect(names()).toEqual(["a"]);
    sent = [];
    await open();
    expect(review()).toBeUndefined();
    expect(sent.some(({ path }) => path.endsWith("/count"))).toBe(false);
  });

  it("creates a season and opens it, but first asks for what is missing, in today's form while seasons do not control sales", async () => {
    await open({ enforced: false });
    await press("New season");
    await submit();
    expect(["Name in Finnish", "Name in English"].map((label) => errorOf(field(label)))).toEqual(["Write the name in Finnish.", "Write the name in English."]);
    expect(errorOf(dayStop(SEASON_DAYS))).toBe("Choose the first and the last day.");
    expect(dayStop(SEASON_DAYS).dataset.day).toBe("2027-05-01");
    expect(writes()).toEqual([]);
    await type(field("Name in Finnish"), " Kesä ");
    await type(field("Name in English"), "Summer");
    await pressDays(SEASON_DAYS, "2028-06-01");
    expect(errorOf(dayStop(SEASON_DAYS))).toBe("Choose the last day.");
    await submit();
    expect(document.activeElement).toBe(dayStop(SEASON_DAYS));
    await pressDays(SEASON_DAYS, "2028-08-31");
    instead = (request) => { if (request.method !== "POST") return undefined; list = [listed("new")]; return { body: { data: { ...summer, id: "new", nameEn: "Summer" } } }; };
    await submit();
    expect(writes()).toEqual([{ path: "/api/admin/seasons", method: "POST", body: { nameFi: "Kesä", nameEn: "Summer", startDate: "2028-06-01", endDate: "2028-08-31", notes: null } }]);
    expect(dialog()).toBeNull();
    expect(window.location.search).toBe("?open=new");
    expect(current()).toEqual(["new"]);
  });

  it("offers the other seasons when the one in the address is gone", async () => {
    list = [listed("a")];
    instead = (request) => request.path.endsWith("/gone") ? { status: 404, body: { code: "NOT_FOUND", message: "Season not found" } } : undefined;
    await open({ query: "?open=gone" });
    expect(text()).toContain("This season does not exist");
    await press("Other seasons");
    expect(window.location.search).toBe("");
    expect(current()).toEqual(["a"]);
  });
});

describe("what a season offers (#827)", () => {
  it.each([
    ["upcoming", { status: "UPCOMING" }, ["Edit dates", "Add a berry", "Start season"], ["Duplicate season", "Complete season", "—", "Delete season"]],
    ["active", {}, ["Pause", "Add a berry"], ["Edit dates", "Duplicate season", "Complete season", "—", "Delete season"]],
    ["paused", { status: "PAUSED" }, ["Edit dates", "Add a berry", "Resume season"], ["Duplicate season", "Complete season", "—", "Delete season"]],
    ["ended", { endDate: "2027-04-30" }, ["Edit dates", "Add a berry", "Complete season"], ["Pause", "Duplicate season", "—", "Delete season"]],
    ["completed", { status: "COMPLETED" }, ["Edit dates", "Copy to next year"], ["Reopen season", "—", "Archive season", "Delete season"]],
    ["archived", { status: "COMPLETED", archivedAt: "2027-09-01" }, ["Copy to next year"], null],
  ] as const)("an %s season: its next step as a button, the rest in a menu with the destructive ones apart", async (_, season, direct, more) => {
    await openSeason([berry("blue")], { season });
    expect(seasonActions()).toEqual([...direct, ...(more ? ["More actions for Summer 2027"] : [])]);
    if (more) expect(await offered("Summer 2027")).toEqual(more);
  });

  it("leaves out what cannot work: deleting a season, or removing a berry, that has sales", async () => {
    await openSeason([berry("blue", { usage: { ...idle, hasSales: true, hasOrders: true } }), berry("rasp")]);
    expect(await offered("Summer 2027")).not.toContain("Delete season");
    expect(await offered("blue")).toEqual(["Edit days", "Pause harvest", "—", "Archive harvest"]);
    expect(await offered("rasp")).toEqual(["Edit days", "Pause harvest", "—", "Archive harvest", "Remove from season"]);
  });

  it("freezes an archived season except for archiving its harvests", async () => {
    await openSeason([berry("blue", { status: "COMPLETED", effectiveStatus: "ARCHIVED" })], { season: { status: "COMPLETED", archivedAt: "2027-09-01" } });
    expect(await offered("blue")).toEqual(["Archive harvest"]);
  });

  it("shows a reader everything but the actions, with links only to modules they can open", async () => {
    await openSeason([upcoming("blue", ["NO_CAPACITY"])], { season: { status: "UPCOMING" }, access: { canManage: false, canPlanCapacity: false, moduleAccess: { orders: false } } });
    expect(text()).toContain("You can look, but not change seasons.");
    expect(seasonActions()).toEqual([]);
    await press("blue, 1 Jul – 31 Jul, No target");
    expect(document.querySelectorAll("[aria-label^='More actions'], ol button, ol a")).toHaveLength(0);
    expect(document.querySelectorAll("ol li")).toHaveLength(3);
    expect([...document.querySelectorAll(".ui-season-links a")].map((link) => link.textContent)).toEqual(["See its days", "Open the product"]);
  });

  it("asks for berries first in an empty season, and keeps starting it within reach", async () => {
    await openSeason([], { season: { status: "UPCOMING" } });
    expect(text()).toContain("Which berries are in this season?");
    expect(buttons(document)).toContain("Add berries");
    expect(await offered("Summer 2027")).toContain("Start season");
  });

  it("on a phone shows one main button, and moves the others into the menu", async () => {
    phone = true;
    await openSeason([berry("blue")], { season: { status: "UPCOMING" } });
    expect(seasonActions()).toEqual(["More actions for Summer 2027"]);
    expect(await offered("Summer 2027")).toEqual(["Edit dates", "Duplicate season", "Complete season", "—", "Delete season"]);
    expect(buttons(document).filter((name) => name === "Start season" || name === "Add a berry")).toEqual(["Add a berry", "Start season"]);
  });

  it("gives the focus back to the menu button after a dialog", async () => {
    await openSeason([berry("blue")]);
    await pick("Summer 2027", "Complete season");
    await press("Not now");
    expect(document.activeElement!.getAttribute("aria-label")).toBe("More actions for Summer 2027");
  });
});

describe("whether customers can order a berry (#820)", () => {
  const states = () => [...document.querySelectorAll("ul[aria-label='Berries in this season'] > li")].map((item) => item.querySelector(".ui-badge")!.textContent);
  const steps = () => [...document.querySelectorAll("ol > li")].map((item) => [item.querySelector("span")!.textContent, item.querySelector("button, a") ? shownText(item.querySelector("button, a")!) : null]);
  const openBerry = (name: string) => press(`${name}, 1 Jul – 31 Jul, No target`);

  it("shows one state per berry; before the season starts, what is missing besides the start", async () => {
    await openSeason([upcoming("blue"), upcoming("rasp", ["NO_CAPACITY"]), berry("cloud"), paused("straw")], { season: { status: "UPCOMING" } });
    expect(states()).toEqual(["Ready", "No litres planned", "On sale", "Paused"]);
  });

  it("lists every step with a button for what this person may do", async () => {
    await openSeason([upcoming("rasp", ["NO_CAPACITY", "PRODUCT_INACTIVE"])], { season: { status: "UPCOMING" } });
    await openBerry("rasp");
    expect(steps()).toEqual([["The season has not started", "Start season"], ["Its harvest has not started", "Start harvest"], ["No litres are planned", "Plan litres"], ["The product is archived", null]]);
    expect(document.querySelector("ol a")!.getAttribute("href")).toBe("/admin/availability?startDate=2027-07-01&productId=rasp&plan=1");
    await press("Start harvest");
    expect(writes()).toEqual([{ path: "/api/admin/seasons/s1/products/rasp", method: "PATCH", body: { action: "update", status: "ACTIVE", assignmentId: "a-rasp", expectedVersion: 2 } }]);
    expect(toast()).toBe("rasp started. It cannot be ordered yet: the season has not started, no litres are planned, the product is archived.");

    await openSeason([upcoming("rasp", ["NO_CAPACITY"])], { season: { status: "UPCOMING" }, access: { canPlanCapacity: false } });
    await openBerry("rasp");
    expect(steps().map(([, action]) => action)).toEqual(["Start season", "Start harvest", null]);
  });

  it("shows a berry for staff orders only as a choice, with the way to change it (#1067)", async () => {
    const staffOnly = () => berry("cloud", { sale: { state: "STAFF_ONLY", missing: ["STAFF_ONLY"] } });
    await openSeason([staffOnly()]);
    expect(states()).toEqual(["Staff orders only"]);
    expect(document.querySelector("ul[aria-label='Berries in this season'] .ui-badge")!.className).toContain("neutral");
    await openBerry("cloud");
    expect(steps()).toEqual([["It is not on the reservation page, so only staff can take orders", "Change"]]);
    expect(document.querySelector("ol a")!.getAttribute("href")).toBe("/admin/products/cloud?section=visibility");
    // Starting the harvest does not warn about it.
    await openSeason([upcoming("rasp", ["STAFF_ONLY"])]);
    await openBerry("rasp");
    await press("Start harvest");
    expect(toast()).toBe("rasp started. It cannot be ordered yet: the season has not started.");
  });

  it("says why the season and a berry are paused, and when no reason is known (#779)", async () => {
    await openSeason([paused("blue", { pauseReason: "Frost" })], { season: { status: "PAUSED", pauseReason: null } });
    expect(text()).toContain("Nobody can order from this season. No reason was recorded.");
    await openBerry("blue");
    expect(text()).toContain("Only blue is paused. Reason: Frost");
  });

  it("compares only berries with a target, and shows more than 100% (#488)", async () => {
    const metrics = (orderCount: number, orderedVolumeMl: number, fulfilledVolumeMl: number) => ({ orderCount, orderedVolumeMl, fulfilledVolumeMl });
    const figures = (label: string) => Object.fromEntries([...document.querySelectorAll(`dl[aria-label="${label}"] > div`)].map((item) => [item.querySelector("dt")!.textContent, item.querySelector("dd")!.textContent]));
    await openSeason([berry("blue", { targetVolumeMl: 10_000, reservedVolumeMl: 1000, orderMetrics: metrics(4, 13_000, 12_500) }), berry("rasp", { reservedVolumeMl: 2000, orderMetrics: metrics(1, 3000, 3000) })]);
    expect(figures("Season figures")).toEqual({ Reserved: "3 L", Orders: "5", Ordered: "16 L", "Handed over": "15,5 L", "Of the target": "125% of 10 L" });
    expect(text()).toContain("The target counts only the 1 berry that has one, of 2.");
    await openBerry("rasp");
    expect(figures("rasp figures")).toEqual({ Planned: "0 L", "Last planned day": "None", Reserved: "2 L", Ordered: "3 L", "Handed over": "3 L" });
    // Without permission to read orders there are no order figures.
    await openSeason([berry("blue", { targetVolumeMl: 10_000, reservedVolumeMl: 1000, orderMetrics: null })]);
    expect(figures("Season figures")).toEqual({ Reserved: "1 L" });
  });
});

describe("starting a season with its berries (#821)", () => {
  const boxes = () => [...dialog()!.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].map((box) => [shownText(box.closest("label")!)!.split(",")[0], box.checked]);
  const mix = [berry("on"), upcoming("blue"), upcoming("rasp", ["NO_CAPACITY"]), paused("cloud", { pauseReason: "Frost", version: 7 }), berry("done", { status: "COMPLETED", sale: { state: "COMPLETED", missing: [] } }), berry("old", { status: "UPCOMING", archivedAt: "2027-01-01", sale: { state: "ARCHIVED", missing: [] } })];

  it("ticks upcoming berries, never paused ones, and sends the chosen ones with their versions", async () => {
    await openSeason(mix, { season: { status: "UPCOMING" } });
    await press("Start season");
    expect(boxes()).toEqual([["blue", true], ["rasp", true], ["cloud", false]]);
    expect(dialogText()).toContain("paused: Frost");
    expect(dialogText()).toContain("rasp cannot be ordered yet. No litres are planned.");
    await tick("rasp");
    expect(dialogText()).not.toContain("cannot be ordered yet.");
    await tick("cloud");
    await submit();
    expect(writes()).toEqual([{ path: "/api/admin/seasons/s1", method: "PATCH", body: { action: "status", status: "ACTIVE", expectedVersion: 4, harvests: [{ assignmentId: "a-blue", expectedVersion: 2 }, { assignmentId: "a-cloud", expectedVersion: 7 }] } }]);
    expect(toast()).toBe("Summer 2027 started");
  });

  it.each([["PAUSED", "Resume season", "resumed"], ["COMPLETED", "Reopen season", "reopened"]] as const)("changes no berry when a %s season starts again, unless staff tick it", async (status, action, done) => {
    await openSeason(mix, { season: { status } });
    if (status === "PAUSED") await press(action); else await pick("Summer 2027", action);
    expect(boxes()).toEqual([["blue", false], ["rasp", false], ["cloud", false]]);
    await submit();
    expect(writes()[0].body).toEqual({ action: "status", status: "ACTIVE", expectedVersion: 4 });
    expect(toast()).toBe(`Summer 2027 ${done}`);
  });

  it("says after starting which berries still cannot be ordered, also when the page then fails to load", async () => {
    await openSeason([upcoming("rasp", ["NO_CAPACITY"]), upcoming("blue")], { season: { status: "UPCOMING" } });
    let saved = false;
    instead = (request) => { if (request.method !== "GET") { saved = true; return undefined; } return saved ? { status: 500, body: { message: "Database busy" } } : undefined; };
    await press("Start season");
    await submit();
    expect(toast()).toBe("Summer 2027 started. Cannot be ordered yet: rasp.");
    expect(text()).toContain("The season did not load");
  });

  it("names the berry a refusal is about and loads the latest version", async () => {
    await openSeason(mix, { season: { status: "UPCOMING" } });
    instead = refuse("STALE_VERSION", { detail: { productId: "blue" } });
    await press("Start season");
    await submit();
    expect(dialogText()).toContain("blue: Somebody else changed this.");
    const before = reads("/api/admin/seasons/s1");
    await press("Load the latest version");
    expect(dialogText()).not.toContain("Not saved.");
    expect(field("blue").checked).toBe(true);
    expect(reads("/api/admin/seasons/s1")).toBeGreaterThan(before);
  });
});

describe("pausing (#779)", () => {
  it("asks for a reason before pausing the season, and keeps it when the server refuses", async () => {
    await openSeason([berry("blue")]);
    await press("Pause");
    expect(dialogText()).toContain("not even staff by phone");
    expect(dialogText()).toContain("Every berry in it pauses too.");
    await submit();
    expect(errorOf(field("Reason"))).toContain("Write a short reason");
    expect(writes()).toEqual([]);
    await type(field("Reason"), " Van broken ");
    instead = refuse("VALIDATION_ERROR", { fieldErrors: { reason: "Write 2 to 500 characters" } }, 422);
    await submit();
    expect(errorOf(field("Reason"))).toBe("Write 2 to 500 characters");
    expect(field("Reason").value).toBe(" Van broken ");
    instead = () => undefined;
    await submit();
    expect(writes().at(-1)).toEqual({ path: "/api/admin/seasons/s1", method: "PATCH", body: { action: "status", status: "PAUSED", reason: "Van broken", expectedVersion: 4 } });
    expect(dialog()).toBeNull();
  });

  it("asks for a reason in the harvest form only when its state changes to paused", async () => {
    await openSeason([berry("blue"), paused("rasp")]);
    const asks = () => [...dialog()!.querySelectorAll("label")].some((label) => label.textContent === "Reason");
    await pick("rasp", "Edit days");
    expect(asks()).toBe(false);
    await press("Cancel");
    await pick("blue", "Edit days");
    expect(asks()).toBe(false);
    await type(field("State"), "PAUSED");
    await type(field("Reason"), "Heavy rain");
    await submit();
    await pick("blue", "Edit days");
    await type(field("State"), "COMPLETED");
    await submit();
    expect(writes().map(({ body }) => [body?.status, body?.reason])).toEqual([["PAUSED", "Heavy rain"], ["COMPLETED", undefined]]);
  });
});

describe("closing a season or a harvest", () => {
  it("names the berries that block completing, archiving and deleting, and offers no way to send it", async () => {
    await openSeason([berry("blue", { usage: { ...idle, hasUnfinishedOrders: true, hasOrders: true } }), berry("rasp", { status: "COMPLETED" })]);
    await pick("Summer 2027", "Complete season");
    expect(dialogText()).toContain("blue: has unfinished orders");
    expect(dialogText()).not.toContain("rasp");
    expect(buttons(dialog())).toEqual(["Close"]);
    await press("Close");
    await pick("Summer 2027", "Delete season");
    expect(dialogText()).toContain("rasp: still in this season");
    expect(buttons(dialog())).toEqual(["Close"]);

    await openSeason([berry("blue"), berry("rasp", { status: "COMPLETED" })], { season: { status: "COMPLETED" } });
    await pick("Summer 2027", "Archive season");
    expect(dialogText()).toContain("blue: its harvest is active, not completed");
    expect(dialogText()).not.toContain("rasp");
    expect(buttons(dialog())).toEqual(["Close"]);
    expect(writes()).toEqual([]);
  });

  it("says how many people wait for new days before a season is completed, and still completes it (#1464)", async () => {
    for (const [peopleWaiting, said] of [[3, "3 people still wait for new days. Completing deletes their places on the waiting list."], [1, "1 person still waits for new days. Completing deletes their place on the waiting list."], [0, null], [null, null]] as const) {
      await openSeason([berry("blue")], { peopleWaiting });
      await pick("Summer 2027", "Complete season");
      if (said) expect(dialogText()).toContain(said);
      else expect(dialogText()).not.toMatch(/wait/);
      expect(dialog()!.querySelector("a")?.getAttribute("href")).toBe(said ? "/admin/waiting-list" : undefined);
      sent = [];
      await press("Complete season");
      expect(writes()).toHaveLength(1);
    }
    // Nothing can be completed yet, so there is nothing to warn about.
    await openSeason([berry("blue", { usage: { ...idle, hasUnfinishedOrders: true } })], { peopleWaiting: 3 });
    await pick("Summer 2027", "Complete season");
    expect([buttons(dialog()), dialogText().includes("still wait")]).toEqual([["Close"], false]);
  });

  it("says it also when one harvest is completed, only for the state Completed (#1464)", async () => {
    await openSeason([berry("blue", { peopleWaiting: 2 })]);
    await pick("blue", "Edit days");
    for (const [state, warns] of [["PAUSED", false], ["COMPLETED", true], ["ACTIVE", false], ["COMPLETED", true]] as const) {
      await type(field("State"), state);
      expect(dialogText().includes("2 people still wait for new days.")).toBe(warns);
    }
    expect(dialog()!.querySelector("a[href^='/admin/waiting-list']")?.getAttribute("href")).toBe("/admin/waiting-list?productId=blue");
    await submit();
    expect(writes()).toMatchObject([{ body: { status: "COMPLETED" } }]);
  });

  it("completes a season, and leaves the address of one it deleted", async () => {
    await openSeason([berry("blue")]);
    await pick("Summer 2027", "Complete season");
    await press("Complete season");
    expect(writes()).toEqual([{ path: "/api/admin/seasons/s1", method: "PATCH", body: { action: "status", status: "COMPLETED", expectedVersion: 4 } }]);
    sent = [];
    await openSeason([], { query: "?open=s1" });
    await pick("Summer 2027", "Delete season");
    await press("Delete season");
    expect(writes()).toEqual([{ path: "/api/admin/seasons/s1?expectedVersion=4", method: "DELETE", body: undefined }]);
    expect(window.location.search).toBe("");
  });

  it("offers archiving instead of removing a berry that has orders or litres", async () => {
    await openSeason([berry("blue", { usage: { ...idle, hasOrders: true, orderCount: 3, plannedDays: 1 } }), berry("rasp", { usage: { ...idle, hasOrders: true, orderCount: null, plannedDays: 4 } })]);
    await pick("blue", "Remove from season");
    expect(dialogText()).toContain("It has 3 orders and 1 day with planned or reserved litres, so");
    expect(buttons(dialog())).toEqual(["Close"]);
    await press("Close");
    await pick("rasp", "Remove from season");
    expect(dialogText()).toContain("It has orders and 4 days with planned or reserved litres, so");
  });

  it("warns that sale dates can move until seasons control sales, and still says what blocks archiving (#835)", async () => {
    const blocked = [berry("blue", { usage: { ...idle, hasUnfinishedOrders: true, hasOrders: true, orderCount: 1 } })];
    for (const enforced of [false, true]) {
      await openSeason(blocked, { enforced });
      await pick("blue", "Archive harvest");
      expect(dialogText().includes("this can change the dates the berry sells on")).toBe(!enforced);
      expect(dialogText()).toContain("Finish or cancel its open orders first.");
      expect(buttons(dialog())).toEqual(["Close"]);
    }
  });

  it("promises that completing stops orders only when seasons control sales (#757)", async () => {
    for (const enforced of [false, true]) {
      await openSeason([], { enforced });
      expect(text().includes("Completing it does not.")).toBe(!enforced);
      await pick("Summer 2027", "Complete season");
      expect(dialogText().includes("Customers can still order its days")).toBe(!enforced);
    }
  });
});

describe("saving next to other people", () => {
  const LOADED = "2027-01-02T08:00:00.000Z";
  const changed = (...changedFields: string[]) => ({ detail: { changedFields, updatedBy: "Maija Mäkinen", updatedAt: "2027-01-03T08:15:00.000Z" } });

  it("names who changed which fields of a season, and sends when it was read (#1118)", async () => {
    await openSeason([berry("blue", { updatedAt: LOADED })], { season: { updatedAt: LOADED } });
    instead = refuse("STALE_VERSION", changed("endDate", "status"));
    await pick("Summer 2027", "Edit dates");
    await submit();
    expect(dialogText()).toMatch(/Maija Mäkinen changed last day, state \(.+\)\. Load the latest version before you save\./);
    await press("Load the latest version");
    await press("Cancel");
    await pick("Summer 2027", "Complete season");
    await press("Complete season");
    expect(text()).toMatch(/Nothing was saved\. Maija Mäkinen changed last day, state \(.+\)\. The latest version is shown now\./);
    expect(writes().map(({ body }) => body)).toMatchObject([{ action: "update", expectedVersion: 4, expectedUpdatedAt: LOADED }, { action: "status", expectedVersion: 4, expectedUpdatedAt: LOADED }]);
  });

  it("names who changed a harvest, also one that changes with its season (#1118)", async () => {
    await openSeason([upcoming("blue")].map((harvest) => ({ ...harvest, updatedAt: LOADED })), { season: { status: "UPCOMING" } });
    instead = refuse("STALE_VERSION", { detail: { ...changed("targetVolumeMl").detail, productId: "blue" } });
    await press("Start season");
    await submit();
    expect(dialogText()).toMatch(/blue: Maija Mäkinen changed target \(.+\)\./);
    expect(writes()[0].body).toMatchObject({ harvests: [{ assignmentId: "a-blue", expectedUpdatedAt: LOADED }] });
    await press("Load the latest version");
    await press("Not yet");
    await pick("blue", "Remove from season");
    await press("Remove from season");
    expect(new URL(writes()[1].path, "http://localhost").searchParams.get("expectedUpdatedAt")).toBe(LOADED);
    expect(text()).toContain("Maija Mäkinen changed target");
  });

  it("does not overwrite someone else's change: the form offers the latest, and a one-click action shows it", async () => {
    await openSeason([paused("blue")]);
    instead = refuse("STALE_VERSION");
    await pick("blue", "Edit days");
    await submit();
    expect(dialogText()).toContain("Somebody else changed this.");
    await press("Load the latest version");
    expect(dialogText()).not.toContain("Somebody else changed this.");
    await press("Cancel");
    const before = reads("/api/admin/seasons/s1");
    await pick("blue", "Resume harvest");
    expect(text()).toContain("Nothing was saved. Somebody else changed this season. The latest version is shown now.");
    expect(reads("/api/admin/seasons/s1")).toBe(before + 1);
  });

  it("asks for the latest version when the harvest was removed or replaced meanwhile (#761)", async () => {
    await openSeason([berry("blue")]);
    instead = refuse("NOT_FOUND", {}, 404);
    await pick("blue", "Edit days");
    await submit();
    expect(buttons(dialog())).toContain("Load the latest version");
    shown = { ...shown, assignments: [berry("blue", { id: "a-other" })] };
    await press("Load the latest version");
    expect(dialog()).toBeNull();
  });

  /** Somebody else saves `latest` while the form on screen is open; then staff save, and load the latest version. */
  async function meets(latest: Partial<typeof shown>) {
    instead = refuse("STALE_VERSION");
    await submit();
    shown = { ...shown, ...latest };
    instead = () => undefined;
    sent = [];
    await press("Load the latest version");
  }

  it("goes on with the latest version of a harvest, and keeps what was typed where nobody else changed it (#1287)", async () => {
    await openSeason([berry("blue")]);
    await pick("blue", "Edit days");
    await type(field("Target"), "12");
    await pressDays(HARVEST_DAYS, "2027-07-05", "2027-08-10");
    await meets({ assignments: [berry("blue", { endDate: "2027-08-20", notes: "Lake side", version: 7 })] });
    expect(toast()).toBe("The latest version is loaded");
    expect(dialogText()).not.toContain("Not saved.");
    expect(dialog()!.contains(document.activeElement)).toBe(true);
    expect(chosenIn(calendar(HARVEST_DAYS))).toBe("5 Jul – 20 Aug 2027");
    expect(dialog()!.querySelector("textarea")?.value).toBe("Lake side");
    await submit();
    expect(writes().map(({ body }) => body)).toMatchObject([{ startDate: "2027-07-05", endDate: "2027-08-20", targetVolumeMl: 12_000, notes: "Lake side", expectedVersion: 7 }]);

    // A typed first day after their last day: the days are theirs.
    await openSeason([berry("blue")]);
    await pick("blue", "Edit days");
    await pressDays(HARVEST_DAYS, "2027-08-10", "2027-08-15");
    await meets({ assignments: [berry("blue", { endDate: "2027-07-20", version: 3 })] });
    expect(chosenIn(calendar(HARVEST_DAYS))).toBe("1 Jul – 20 Jul 2027");
  });

  it("goes on with the latest version of a season, also in the form on top of a harvest (#1287)", async () => {
    await openSeason([berry("blue"), berry("rasp")]);
    await pick("Summer 2027", "Edit dates");
    await type(field("Name in English"), "Long summer");
    await meets({ season: { ...summer, startDate: "2027-07-10", nameFi: "Pitkä kesä", version: 5 }, assignments: [berry("blue", { startDate: "2027-07-10", version: 3 }), berry("rasp", { startDate: "2027-07-10", version: 3 })] });
    await submit();
    expect(writes()[0].body).toMatchObject({ nameEn: "Long summer", nameFi: "Pitkä kesä", startDate: "2027-07-10", endDate: "2027-08-31", expectedVersion: 5 });
    expect(writes()[0].body).not.toHaveProperty("harvests");

    await openSeason([berry("blue")]);
    await pick("blue", "Edit days");
    await press("Earlier month");
    await press("Earlier month. The season starts in June.");
    await press("Change the season’s days");
    await pressDays(SEASON_DAYS, "2027-06-10", "2027-08-31");
    instead = refuse("STALE_VERSION");
    await submitTop();
    shown = { ...shown, season: { ...summer, notes: "Theirs", version: 9 } };
    instead = () => undefined;
    sent = [];
    await press("Load the latest version");
    await submitTop();
    expect(writes()[0].body).toMatchObject({ startDate: "2027-06-10", notes: "Theirs", expectedVersion: 9 });
  });

  it("unticks a berry whose state somebody else changed before the season starts, and keeps the other ticks (#1301)", async () => {
    await openSeason([upcoming("blue"), upcoming("rasp"), upcoming("straw"), paused("cloud")], { season: { status: "UPCOMING" } });
    await press("Start season");
    await tick("straw");
    await tick("cloud");
    const ticks = () => ["blue", "rasp", "straw", "cloud"].map((name) => field(name).checked);
    expect(ticks()).toEqual([true, true, false, true]);
    await meets({ assignments: [paused("blue", { version: 7 }), upcoming("rasp"), upcoming("straw"), paused("cloud", { version: 3 })] });
    expect(ticks()).toEqual([false, true, false, true]);
    await submit();
    expect(writes()[0].body).toMatchObject({ harvests: [{ assignmentId: "a-rasp", expectedVersion: 2 }, { assignmentId: "a-cloud", expectedVersion: 3 }] });
  });

  it("keeps the reason of a pause, and closes a form that no longer applies (#1287)", async () => {
    await openSeason([berry("blue")]);
    await pick("blue", "Pause harvest");
    await type(field("Reason"), "Heavy rain");
    await meets({ assignments: [berry("blue", { targetVolumeMl: 5_000, version: 3 })] });
    await submit();
    expect(writes()[0].body).toMatchObject({ status: "PAUSED", reason: "Heavy rain", expectedVersion: 3 });

    await openSeason([berry("blue")]);
    await pick("blue", "Pause harvest");
    await type(field("Reason"), "Heavy rain");
    await meets({ assignments: [paused("blue", { version: 3 })] });
    expect(dialog()).toBeNull();
    expect(writes()).toEqual([]);
  });

  it("keeps the form and says so when the latest version does not load (#1287)", async () => {
    await openSeason([berry("blue")]);
    await pick("blue", "Edit days");
    await type(field("Target"), "12");
    instead = refuse("STALE_VERSION");
    await submit();
    instead = (request) => request.method === "GET" ? { status: 503, body: { code: "UNAVAILABLE", message: "No" } } : undefined;
    await press("Load the latest version");
    expect(dialogText()).toContain("The latest version did not load.");
    expect(field("Target").value).toBe("12");
    expect(buttons(dialog())).toContain("Load the latest version");
  });

  it("never pairs an open form's old values with a newer version, and keeps the form when an earlier action finishes", async () => {
    await openSeason([paused("blue")]);
    let finish = () => {};
    instead = (request) => request.method === "GET" ? undefined : request.body?.targetVolumeMl === undefined ? new Promise((resolve) => { finish = () => resolve({ body: { data: {} } }); }) : { status: 409, body: { code: "STALE_VERSION", message: "Changed" } };
    await pick("blue", "Resume harvest");
    await pick("blue", "Edit days");
    await type(field("Target"), "12");
    shown = { ...shown, assignments: [paused("blue", { version: 3 })] };
    await act(async () => finish());
    await settle();
    expect(toast()).toBe("blue resumed");
    expect(field("Target").value).toBe("12");
    await submit();
    expect(writes().map(({ body }) => body)).toMatchObject([{ status: "ACTIVE", expectedVersion: 2 }, { status: "PAUSED", targetVolumeMl: 12_000, expectedVersion: 2 }]);
    expect(dialogText()).toContain("Somebody else changed this.");
  });

  it("saves once and stays open while a save is running", async () => {
    await openSeason([], { enforced: false });
    let finish = () => {};
    instead = (request) => request.method === "GET" ? undefined : new Promise((resolve) => { finish = () => resolve({ body: { data: { season: { ...summer, id: "copy" } } } }); });
    await pick("Summer 2027", "Duplicate season");
    await submit();
    await submit();
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(dialog()).not.toBeNull();
    expect(writes()).toHaveLength(1);
    await act(async () => finish());
    await settle();
    expect(window.location.search).toBe("?open=copy");
    expect(dialog()).toBeNull();
  });
});

describe("dates of a season and its harvests", () => {
  it("offers a harvest only days it can have, for the same reasons the server has (#1246)", async () => {
    await openSeason([berry("blue", { usage: { ...idle, hasOrders: true, orderDays: { first: "2027-07-01", last: "2027-07-20" } }, otherHarvests: [{ startDate: "2027-08-20", endDate: "2027-09-10", seasonName: "Autumn" }] })]);
    await pick("blue", "Edit days");
    expect(document.activeElement).toBe(dayStop(HARVEST_DAYS));
    for (const [day, why] of [
      ["2027-07-05", "5 July has orders before and after it, so it stays in the harvest."],
      ["2027-08-25", "25 August is taken. blue is in Autumn on 20 Aug – 10 Sept."],
    ]) { await pressDays(HARVEST_DAYS, day); expect(saidIn(calendar(HARVEST_DAYS))).toBe(why); }
    expect(chosenIn(calendar(HARVEST_DAYS))).toBe("1 Jul – 31 Jul 2027");
    await pressDays(HARVEST_DAYS, "2027-06-25", "2027-08-19");
    await submit();
    expect(writes()[0].body).toMatchObject({ action: "update", assignmentId: "a-blue", startDate: "2027-06-25", endDate: "2027-08-19", expectedVersion: 2 });
  });

  it("keeps the days with orders of every harvest inside an edited season (#1246)", async () => {
    await openSeason([berry("blue", { usage: { ...idle, orderDays: { first: "2027-07-10", last: "2027-07-12" } } }), berry("rasp", { usage: { ...idle, orderDays: { first: "2027-07-20", last: "2027-07-20" } } })]);
    await pick("Summer 2027", "Edit dates");
    await pressDays(SEASON_DAYS, "2027-07-15");
    expect(saidIn(calendar(SEASON_DAYS))).toBe("15 July has orders before and after it, so it stays in the season.");
    await pressDays(SEASON_DAYS, "2027-07-10", "2027-07-20");
    // Each harvest is cut to the season, and still holds its own orders.
    expect([...dialog()!.querySelectorAll("fieldset button[aria-expanded]")].map(nameOf)).toEqual(["blue, days 10 Jul – 20 Jul", "rasp, days 10 Jul – 20 Jul"]);
  });

  it("changes the season's days from a harvest and goes on with everything typed (#1246)", async () => {
    await openSeason([berry("blue"), berry("rasp")]);
    await pick("blue", "Edit days");
    await type(field("Target"), "12");
    await press("Add a note for staff");
    await type(dialog()!.querySelector("textarea")!, "North field");
    await pressDays(HARVEST_DAYS, "2027-07-05", "2027-08-31", "2027-08-10");
    const outside = async () => { await act(async () => dialog()!.querySelector<HTMLElement>('[aria-label^="Later month"]')!.click()); await press("Change the season’s days"); };
    await outside();
    // Cancel changes nothing.
    expect(document.activeElement).toBe(dayStop(SEASON_DAYS));
    await press("Cancel");
    expect(writes()).toEqual([]);
    expect(saidIn(calendar(HARVEST_DAYS))).toBe("The season ends in August.");
    await press("Change the season’s days");
    // Longer at the end and shorter at the start: the harvest behind moves along with the season.
    await pressDays(SEASON_DAYS, "2027-07-10", "2027-10-10");
    await submitTop();
    expect(writes()[0]).toMatchObject({ path: "/api/admin/seasons/s1", method: "PATCH", body: { startDate: "2027-07-10", endDate: "2027-10-10", expectedVersion: 4, harvests: [{ assignmentId: "a-blue", expectedVersion: 2 }, { assignmentId: "a-rasp" }] } });
    expect(document.querySelectorAll("[role=dialog]")).toHaveLength(1);
    expect([field("Target").value, dialog()!.querySelector("textarea")!.value]).toEqual(["12", "North field"]);
    // The first day chosen before the way to the season still waits for its last day.
    await pressDays(HARVEST_DAYS, "2027-10-10");
    await submit();
    // Our own change of the season made the next version of this harvest.
    expect(writes()[1].body).toMatchObject({ assignmentId: "a-blue", startDate: "2027-08-10", endDate: "2027-10-10", targetVolumeMl: 12_000, notes: "North field", expectedVersion: 3 });
  });

  it("takes over the days staff gave this harvest in the season's form, unless they had chosen others before (#1246)", async () => {
    for (const [before, after] of [[[], { startDate: "2027-09-10", endDate: "2027-09-20" }], [["2027-08-01", "2027-08-20"], { startDate: "2027-08-15", endDate: "2027-08-20" }]] as const) {
      sent = [];
      await openSeason([berry("blue")]);
      await pick("blue", "Edit days");
      await pressDays(HARVEST_DAYS, ...before);
      await act(async () => { for (let turn = 0; turn < 3; turn += 1) dialog()!.querySelector<HTMLElement>('[aria-label^="Later month"]')!.click(); });
      await act(async () => dialog()!.querySelector<HTMLElement>('[aria-label^="Later month"]')!.click());
      await press("Change the season’s days");
      await pressDays(SEASON_DAYS, "2027-08-15", "2027-10-31");
      await press("blue, days 14 Sept – 14 Oct");
      await pressDays("blue days", "2027-09-10", "2027-09-20");
      await submitTop();
      await submit();
      expect(writes().map(({ body }) => body)).toMatchObject([{ harvests: [{ startDate: "2027-09-10", endDate: "2027-09-20" }] }, { ...after, expectedVersion: 3 }]);
    }
  });

  it("asks before it drops days that are not saved, and keeps the focus in the calendar (#1246)", async () => {
    await openSeason([berry("blue")]);
    await pick("blue", "Edit days");
    await press("Use the whole season");
    expect((document.activeElement as HTMLElement).dataset.day).toBe("2027-06-01");
    await press("Cancel");
    expect(text()).toContain("Leave without saving?");
  });

  it("does not hide somebody else's change of the harvest behind a change of the season", async () => {
    await openSeason([berry("blue")]);
    await pick("blue", "Edit days");
    await press("Earlier month");
    await press("Earlier month. The season starts in June.");
    shown = { ...shown, assignments: [berry("blue", { version: 7 })] };
    await press("Change the season’s days");
    await pressDays(SEASON_DAYS, "2027-07-10", "2027-08-31");
    await submitTop();
    await submit();
    expect(writes().map(({ body }) => (body?.harvests as Array<{ expectedVersion: number }> | undefined)?.[0].expectedVersion ?? body?.expectedVersion)).toEqual([7, 2]);
  });

  it("keeps the typed values and marks the date when harvest dates conflict, until that date changes", async () => {
    await openSeason([berry("blue")]);
    instead = refuse("SEASON_WINDOW_CONFLICT", { fieldErrors: { startDate: "Overlaps July" } });
    await pick("blue", "Edit days");
    await type(field("Target"), "0,5");
    await submit();
    expect(writes()[0].body).toMatchObject({ targetVolumeMl: 500, startDate: "2027-07-01", expectedVersion: 2 });
    expect(errorOf(dayStop(HARVEST_DAYS))).toBe("Overlaps July");
    expect(document.activeElement).toBe(dayStop(HARVEST_DAYS));
    await pressDays(HARVEST_DAYS, "2027-07-02", "2027-07-31");
    expect(errorOf(dayStop(HARVEST_DAYS))).toBeUndefined();
    expect(field("Target").value).toBe("0,5");
  });

  it("saves new dates for the harvests a moved season leaves out, and only those (#710)", async () => {
    await openSeason([berry("blue", { startDate: "2027-06-01", endDate: "2027-08-31" }), berry("rasp", { startDate: "2027-06-10" }), berry("fits"), berry("old", { startDate: "2027-06-01", archivedAt: "2027-01-01" })]);
    await pick("Summer 2027", "Edit dates");
    const moves = () => [...dialog()!.querySelectorAll<HTMLElement>("fieldset button[aria-expanded]")];
    expect(moves()).toEqual([]);
    await pressDays(SEASON_DAYS, "2027-07-01");
    // Without a last day nobody knows yet what fits.
    expect(moves()).toEqual([]);
    await pressDays(SEASON_DAYS, "2027-09-30");
    expect(moves().map(nameOf)).toEqual(["blue, days 1 Jul – 30 Sept", "rasp, days 10 Jul – 30 Aug"]);
    await act(async () => moves()[1].click());
    await pressDays("rasp days", "2027-07-20", "2027-08-30");
    // Untouched days keep following the season; chosen ones stay, cut to the season.
    await pressDays(SEASON_DAYS, "2027-07-01", "2027-08-15");
    expect(moves().map(nameOf)).toEqual(["blue, days 1 Jul – 15 Aug", "rasp, days 20 Jul – 15 Aug"]);
    await pressDays(SEASON_DAYS, "2027-07-01", "2027-09-30");
    instead = refuse("SEASON_WINDOW_CONFLICT", { fieldErrors: { "harvests.a-rasp.startDate": "Overlaps July" }, detail: { productId: "rasp" } });
    await submit();
    expect(dialogText()).toContain("rasp: Refused");
    expect(moves().map(errorOf)).toEqual([undefined, "Overlaps July"]);
    expect(document.activeElement).toBe(moves()[1]);
    instead = () => undefined;
    await submit();
    expect(writes().at(-1)?.body).toMatchObject({ action: "update", expectedVersion: 4, startDate: "2027-07-01", endDate: "2027-09-30", harvests: [
      { assignmentId: "a-blue", startDate: "2027-07-01", endDate: "2027-09-30", expectedVersion: 2 },
      { assignmentId: "a-rasp", startDate: "2027-07-20", endDate: "2027-08-30", expectedVersion: 2 },
    ] });
    expect(toast()).toBe("Summer 2027 saved, with new days for 2 berries");
  });

  it("offers the latest version only when a harvest the form does not show stops the new dates (#710)", async () => {
    await openSeason([berry("blue", { archivedAt: "2027-01-01" })]);
    await pick("Summer 2027", "Edit dates");
    instead = refuse("SEASON_WINDOW_CONFLICT", { detail: { assignmentIds: ["added-later"], productIds: ["new"] } });
    await submit();
    expect(buttons(dialog())).toContain("Load the latest version");
    // A known archived harvest is a real refusal; reloading would not help.
    instead = refuse("SEASON_WINDOW_CONFLICT", { detail: { assignmentIds: ["a-blue"], productIds: ["blue"] } });
    await submit();
    expect(dialogText()).toContain("blue: Refused");
    expect(buttons(dialog())).not.toContain("Load the latest version");
  });

  it("offers what to copy when duplicating to next year, and no targets without berries (#788)", async () => {
    await openSeason([berry("blue")], { enforced: false });
    instead = (request) => request.method === "GET" ? undefined : { body: { data: { season: { ...summer, id: "copy" } } } };
    await pick("Summer 2027", "Duplicate season");
    expect(chosenIn(calendar(SEASON_DAYS))).toBe("1 Jun – 31 Aug 2028");
    const targets = () => { const { checked, disabled } = field("Copy their targets"); return { checked, disabled }; };
    expect(targets()).toEqual({ checked: true, disabled: false });
    await tick("Copy the berries");
    expect(targets()).toEqual({ checked: false, disabled: true });
    await submit();
    expect(writes()[0].body).toMatchObject({ action: "clone", sourceSeasonId: "s1", startDate: "2028-06-01", copyProducts: false, copyTargets: false });
  });
});

describe("adding berries (#826)", () => {
  const winter = { startDate: "2027-05-20", endDate: "2027-06-10", seasonName: "Spring 2027" };
  const option = (id: string, harvests: object[] = []) => ({ id, nameFi: `${id}-fi`, nameEn: id, color: null, harvests, legacyReservations: [] as object[] });
  const row = (index: number) => dialog()!.querySelectorAll<HTMLElement>("fieldset")[index];
  const inRow = (index: number, label: string) => field(label, row(index));
  const daysOf = (index: number) => row(index).querySelector<HTMLElement>("button[aria-expanded]")!;
  async function openAdd(...products: object[]) { options = products; await openSeason([berry("blue")]); await press("Add a berry"); }

  it("adds several together, and after a refusal keeps them all with one reason", async () => {
    await openAdd(option("rasp"), option("straw"), option("cloud"));
    await tick("rasp");
    await tick("straw");
    instead = refuse("SEASON_WINDOW_CONFLICT", { fieldErrors: { startDate: "Overlaps Spring 2027" }, detail: { productId: "straw" } });
    await press("Add 2 berries");
    await submit();
    expect(dialogText()).toContain("Nothing was added.");
    expect(["rasp", "straw", "cloud"].map((name) => field(name).checked)).toEqual([true, true, false]);
    expect(row(0).textContent).not.toContain("Overlaps");
    expect(row(1).textContent!.match(/overlap/gi)).toHaveLength(1);
    // The reason was about the old dates.
    expect(document.activeElement).toBe(daysOf(1));
    await act(async () => daysOf(1).click());
    await pressDays("straw days", "2027-06-11", "2027-08-31");
    expect(row(1).textContent).not.toContain("Overlaps");
    instead = () => undefined;
    sent = [];
    await submit();
    expect(writes()).toEqual([{ path: "/api/admin/seasons/s1/products", method: "POST", body: { items: [
      { productId: "rasp", startDate: "2027-06-01", endDate: "2027-08-31", status: "UPCOMING", targetVolumeMl: null, notes: null },
      { productId: "straw", startDate: "2027-06-11", endDate: "2027-08-31", status: "UPCOMING", targetVolumeMl: null, notes: null },
    ] } }]);
    expect(toast()).toBe("2 berries added");
  });

  it("says the result is not known without an answer, and not that trying again is safe (#1277)", async () => {
    await openAdd(option("rasp"));
    await tick("rasp");
    for (const answer of [() => { throw new TypeError("Failed to fetch"); }, refuse("UNAVAILABLE", { correlationId: "c-2" }, 503)]) {
      instead = (request) => request.method === "GET" ? undefined : answer(request);
      await submit();
      expect(dialogText()).toContain("It is not known if the berries were added.");
      expect(dialogText()).toContain("The shop did not answer. Check the season before you try again.");
      expect(dialogText()).not.toMatch(/Nothing was added|Trying again is safe/);
      expect(field("rasp").checked).toBe(true);
    }
    expect(dialogText()).toContain("(Reference: c-2)");
  });

  it("starts a berry with the longest free part of the season, and takes no berry without a free day (#1246)", async () => {
    await openAdd(option("rasp", [winter]), option("full", [{ ...winter, endDate: "2027-12-31" }]));
    expect(field("full").disabled).toBe(true);
    expect(row(1).textContent).toContain("full is in Spring 2027 on 20 May – 31 Dec, so no day is free.");
    await tick("rasp");
    expect(nameOf(daysOf(0))).toBe("rasp, days 11 Jun – 31 Aug");
    await act(async () => daysOf(0).click());
    await pressDays("rasp days", "2027-06-10");
    expect(saidIn(calendar("rasp days"))).toBe("10 June is taken. rasp is in Spring 2027 on 20 May – 10 Jun.");
    expect(nameOf(daysOf(0))).toBe("rasp, days 11 Jun – 31 Aug");
    await pressDays("rasp days", "2027-06-20");
    await submit();
    expect(errorOf(daysOf(0))).toBe("Choose the last day.");
    expect(writes()).toEqual([]);
  });

  it("changes the season's days on the way, keeps every berry, and shows days that others hold there (#1246)", async () => {
    await openAdd(option("rasp"), option("straw"));
    await tick("rasp");
    await tick("straw");
    await press("Add a target or a note for straw");
    await type(inRow(1, "Target"), "40");
    await act(async () => daysOf(0).click());
    await press("Later month");
    await press("Later month. The season ends in August.");
    await press("Change the season’s days");
    await pressDays(SEASON_DAYS, "2027-06-01", "2027-10-31");
    options = [option("rasp", [{ startDate: "2027-09-10", endDate: "2027-09-20", seasonName: "Autumn" }]), option("straw")];
    await submitTop();
    expect(["rasp", "straw"].map((name) => field(name).checked)).toEqual([true, true]);
    expect(inRow(1, "Target").value).toBe("40");
    await pressDays("rasp days", "2027-09-10");
    expect(saidIn(calendar("rasp days"))).toBe("10 September is taken. rasp is in Autumn on 10 Sept – 20 Sept.");
    await pressDays("rasp days", "2027-09-01", "2027-09-09");
    expect(dayIn(calendar("rasp days"), "2027-09-25")!.hasAttribute("aria-disabled")).toBe(false);
    await submit();
    expect(writes()[1].body).toMatchObject({ items: [{ productId: "rasp", startDate: "2027-09-01", endDate: "2027-09-09" }, { productId: "straw", startDate: "2027-06-01", endDate: "2027-08-31", targetVolumeMl: 40_000 }] });
  });

  it("marks only the target when that is wrong, and starts the harvest at once when asked", async () => {
    await openAdd(option("rasp"));
    await tick("rasp");
    await press("Add a target or a note for rasp");
    await type(inRow(0, "Target"), "many");
    await submit();
    expect(errorOf(inRow(0, "Target"))).toBe("Write the litres, such as 900.");
    expect(errorOf(daysOf(0))).toBeUndefined();
    await type(inRow(0, "Target"), "40");
    await tick("Start it at once");
    await submit();
    expect(writes()[0].body).toMatchObject({ items: [{ productId: "rasp", status: "ACTIVE", targetVolumeMl: 40_000 }] });
    expect(toast()).toBe("rasp added");
  });

  it("gives each berry its litres on its weekdays, leaves out days that passed, and starts them at once (#1247)", async () => {
    options = [option("rasp"), option("straw"), option("cloud")];
    // A Thursday, so Friday is the first day left for Mon–Fri after it.
    await openSeason([berry("blue")], { today: "2027-08-26" });
    await press("Add a berry");
    for (const name of ["rasp", "straw", "cloud"]) await tick(name);
    expect(field("Start them at once").checked).toBe(false);
    expect(row(0).textContent).toContain("You can add litres later. It is not on sale until then.");
    await type(inRow(0, "Litres per day"), "25");
    await type(inRow(0, "On"), "MON_FRI");
    expect(shownText(row(0))).toContain("4 days, 100 L in all. 62 days have passed and get no litres.");
    await type(inRow(1, "Litres per day"), "7,5");
    await type(inRow(1, "On"), "SAT_SUN");
    expect(shownText(row(1))).toContain("2 days, 15 L in all.");
    expect(field("Start them at once").checked).toBe(true);
    await submit();
    expect(writes()[0].body).toMatchObject({ items: [
      { productId: "rasp", status: "ACTIVE", litres: { capacityMl: 25_000, dates: ["2027-08-26", "2027-08-27", "2027-08-30", "2027-08-31"] } },
      { productId: "straw", status: "ACTIVE", litres: { capacityMl: 7500, dates: ["2027-08-28", "2027-08-29"] } },
      { productId: "cloud", status: "ACTIVE" },
    ] });
    expect((writes()[0].body!.items as object[])[2]).not.toHaveProperty("litres");
  });

  it("explains wrong litres, and more than one save takes, before it saves (#1247)", async () => {
    await openAdd(...Array.from({ length: 11 }, (_, index) => option(`berry-${index}`)));
    await tick("berry-0");
    await type(inRow(0, "Litres per day"), "0");
    await submit();
    expect(errorOf(inRow(0, "Litres per day"))).toBe("Write the litres, such as 25.");
    expect(document.activeElement).toBe(inRow(0, "Litres per day"));
    await type(inRow(0, "Litres per day"), "10");
    for (let index = 1; index < 11; index += 1) { await act(async () => row(index).querySelector<HTMLInputElement>("input")!.click()); await type(inRow(index, "Litres per day"), "10"); }
    // 11 berries on 92 days.
    expect(dialogText()).toContain("These berries have 1012 days with litres together, and one save takes 1000.");
    await submit();
    expect(writes()).toEqual([]);
    await type(inRow(10, "Litres per day"), "");
    expect(dialogText()).not.toContain("one save takes");
  });

  it("names the days where orders without a harvest already hold litres (#1247)", async () => {
    await openAdd({ ...option("rasp"), legacyReservations: [{ date: "2027-07-03", reservedMl: 4000, remainingMl: 6000 }, { date: "2027-07-05", reservedMl: 1000, remainingMl: 30_000 }] });
    await tick("rasp");
    expect(dialogText()).not.toContain("twice");
    await type(inRow(0, "Litres per day"), "25");
    expect(dialogText()).toContain("1 day of rasp may sell the same berries twice.");
    expect(dialogText()).toContain("Plan at most 6 L on 3 July.");
    // 3 July is a Saturday.
    await type(inRow(0, "On"), "MON_FRI");
    expect(dialogText()).not.toContain("twice");
  });

  it.each([["who may not plan litres", { access: { canPlanCapacity: false } }], ["before seasons control sales", { enforced: false }]])("shows no litres to staff %s (#1247)", async (_, page) => {
    options = [option("rasp")];
    await openSeason([berry("blue")], page);
    await press("Add a berry");
    await tick("rasp");
    expect(dialogText()).not.toContain("Litres per day");
    expect(dialogText()).not.toContain("add litres later");
    await submit();
    expect(writes()[0].body).toEqual({ items: [{ productId: "rasp", startDate: "2027-06-01", endDate: "2027-08-31", status: "UPCOMING", targetVolumeMl: null, notes: null }] });
  });

  it("says how to sell more when every berry is in the season (#1247)", async () => {
    await openAdd();
    expect(dialogText()).toContain("Every berry is already in this season. To sell one of them on more days, choose Edit days in the menu beside it.");
  });
});

describe("the way to a season from a berry (#1247)", () => {
  it("opens an empty season's form once", async () => {
    await open({ query: "?form=new" });
    expect(dialogText()).toContain("New season");
    expect(window.location.search).toBe("");
    await press("Cancel");
    expect(dialog()).toBeNull();
  });

  it("opens the copy of a completed season, which says that its berries come along", async () => {
    await openSeason([berry("blue")], { season: { status: "COMPLETED" }, query: "?open=s1&form=copy", enforced: false });
    expect(dialogText()).toContain("Copy Summer 2027 to next year");
    expect(window.location.search).toBe("?open=s1");
    await press("Cancel");
    expect(text()).toContain("To plan the next one, copy it: the berries and their days come along, one year later.");
    await openSeason([], { season: { status: "COMPLETED" } });
    expect(buttons(document).filter((name) => name.startsWith("Add"))).toEqual([]);
  });

  it("opens no form for staff who may not change seasons", async () => {
    await open({ query: "?form=new", access: { canManage: false } });
    expect(dialog()).toBeNull();
  });
});

describe("dates, links and progress", () => {
  it("suggests harvest dates that always fit the season (#710)", () => {
    const from = { startDate: "2027-06-01", endDate: "2027-08-31" };
    expect(suggestHarvestDates(from, { startDate: "2027-06-01", endDate: "2027-07-31" }, { startDate: "2027-07-10", endDate: "2027-08-20" })).toEqual({ startDate: "2027-07-10", endDate: "2027-07-31" });
    // Shortened to before the harvest starts: nothing of it is left to keep.
    expect(suggestHarvestDates(from, { startDate: "2027-06-01", endDate: "2027-06-30" }, { startDate: "2027-07-10", endDate: "2027-08-20" })).toEqual({ startDate: "2027-06-01", endDate: "2027-06-30" });
  });

  it("places a harvest over the months its season touches, also across a new year", () => {
    const { months, place } = seasonMonths({ startDate: "2026-12-20", endDate: "2027-02-15" });
    expect(months).toEqual(["2026-12-01", "2027-01-01", "2027-02-01"]);
    // All of January is the middle third; its last day counts.
    const january = place({ startDate: "2027-01-01", endDate: "2027-01-31" });
    expect([january.left, january.width].map((value) => value.toFixed(2))).toEqual(["33.33", "33.33"]);
  });

  it("opens the calendar on today inside the harvest, else on its first day", () => {
    const query = (today: string, plan?: boolean) => Object.fromEntries(new URL(availabilityHref(berry("blue"), today, plan), "http://x").searchParams);
    expect(query("2027-07-31")).toEqual({ productId: "blue", startDate: "2027-07-31" });
    expect(query("2027-08-01", true)).toEqual({ productId: "blue", startDate: "2027-07-01", plan: "1" });
    expect(Object.fromEntries(new URL(ordersHref(berry("blue"), "s1"), "http://x").searchParams)).toEqual({ view: "ALL", sharedSeasonId: "s1", productId: "blue", archive: "ALL" });
  });

  it("never rounds up to a target that is not met, and moves a leap day to 28 February", () => {
    expect([targetProgress(2900, 10_000), targetProgress(9999, 10_000), targetProgress(10_000, 10_000), targetProgress(500, 0), targetProgress(500, null)]).toEqual(["29% of 10 L", "99% of 10 L", "100% of 10 L", "Target 0 L", "No target"]);
    expect([nextYear("2028-02-29"), nextYear("2027-12-31")]).toEqual(["2029-02-28", "2028-12-31"]);
  });
});

describe("selling a berry again in the same harvest (#1248)", () => {
  const AGAIN_DAYS = "New days to sell on";
  const sold = { ...idle, hasSales: true, hasOrders: true, orderCount: 3 };
  // Sold 1–20 July and finished; it is 2 August.
  const ended = (values: Partial<SeasonAssignment> = {}) => berry("blue", { endDate: "2027-07-20", sale: { state: "ENDED", missing: [] }, usage: sold, salePeriods: [{ startDate: "2027-07-01", endDate: "2027-07-20" }], otherHarvests: [], ...values });
  const timeline = () => document.querySelector(".ui-season-timeline");
  const offersAgain = () => buttons(timeline()).includes("Sell again");
  const bar = () => document.querySelector(".ui-season-bar-button")!;

  it("is offered exactly for a harvest that sold and ran out, in an active season that has not ended", async () => {
    const full = { sale: { state: "NO_OPEN_DAY" as const, missing: ["NO_OPEN_DAY" as const] }, endDate: "2027-08-20" };
    const cases: Array<[string, SeasonAssignment, Parameters<typeof openSeason>[1], boolean]> = [
      ["ended", ended(), {}, true],
      ["full or closed on every day left", ended(full), {}, true],
      ["without litres from today on", ended({ ...full, sale: { state: "NO_CAPACITY", missing: ["NO_CAPACITY"] } }), {}, true],
      ["never sold", ended({ usage: idle }), {}, false],
      ["still on sale", ended({ endDate: "2027-08-20", sale: { state: "ON_SALE", missing: [] } }), {}, false],
      ["paused", ended({ status: "PAUSED" }), {}, false],
      ["archived", ended({ archivedAt: "2027-07-30" }), {}, false],
      ["in a paused season", ended(), { season: { status: "PAUSED" } }, false],
      ["in a completed season", ended(), { season: { status: "COMPLETED" } }, false],
      ["in a season whose last day passed", ended(), { season: { endDate: "2027-08-01" } }, false],
      ["for staff who may not plan litres", ended(), { access: { canPlanCapacity: false } }, false],
      ["for staff who may not change seasons", ended(), { access: { canManage: false } }, false],
      ["before seasons control sales", ended(), { enforced: false }, false],
    ];
    for (const [situation, assignment, page, offered] of cases) {
      await openSeason([assignment], { today: "2027-08-02", ...page });
      expect(offersAgain(), situation).toBe(offered);
    }
  });

  it("takes the place of Plan litres in the steps once the harvest sold, on a phone, where the row has no button", async () => {
    const steps = () => buttons(document.querySelector(".ui-harvest-steps")).concat([...document.querySelectorAll(".ui-harvest-steps a")].map((link) => shownText(link)!));
    const full = ended({ endDate: "2027-08-20", sale: { state: "NO_OPEN_DAY", missing: ["NO_OPEN_DAY"] } });
    await openSeason([full], { today: "2027-08-02" });
    await act(async () => bar().dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(steps()).toEqual([]);
    expect(offersAgain()).toBe(true);
    phone = true;
    await openSeason([full], { today: "2027-08-02" });
    await act(async () => document.querySelector(".ui-season-berry-card")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(steps()).toEqual(["Sell again"]);
    phone = false;
    await openSeason([ended({ endDate: "2027-08-20", sale: { state: "NO_OPEN_DAY", missing: ["NO_OPEN_DAY"] }, usage: idle })], { today: "2027-08-02" });
    await act(async () => bar().dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(steps()).toEqual(["Plan litres"]);
  });

  it("asks only for the new days and the litres, names the result, and saves once", async () => {
    await openSeason([ended()], { today: "2027-08-02" });
    await press("Sell again");
    expect(dialog()!.querySelector("h2")!.textContent).toBe("Sell blue again");
    expect(dialogText()).toContain("Sold 1 Jul – 20 Jul. Those days and their orders stay as they are.");
    expect(saidIn(calendar(AGAIN_DAYS))).toBe("You can choose days from today, 2 August, to 31 August.");
    await submit();
    expect(errorOf(dayStop(AGAIN_DAYS))).toBe("Choose the new days first.");
    expect(errorOf(field("Litres per day"))).toBe("Write how many litres you can sell each day.");
    await pressDays(AGAIN_DAYS, "2027-08-01");
    expect(saidIn(calendar(AGAIN_DAYS))).toBe("1 August has passed.");
    await pressDays(AGAIN_DAYS, "2027-08-10", "2027-08-30");
    await type(field("Litres per day"), "50");
    expect(dialogText()).toMatch(/21 days, 1\s050 L in all/);
    expect(dialogText()).toContain("It stays one harvest, now 1 Jul – 30 Aug. 21 Jul – 9 Aug stay closed, because there are no litres.");

    let finish: (answer: Answer) => void = () => {};
    instead = (request) => request.method === "PATCH" ? new Promise((resolve) => { finish = resolve; }) : undefined;
    await submit();
    expect(shownText(dialog()!.querySelector("button[type=submit]")!)).toBe("Saving…");
    await submit();
    expect(writes()).toEqual([{ path: "/api/admin/seasons/s1/products/blue", method: "PATCH", body: {
      action: "sell_again", assignmentId: "a-blue", expectedVersion: 2, capacityMl: 50_000, dates: Array.from({ length: 21 }, (_, day) => `2027-08-${String(10 + day).padStart(2, "0")}`),
    } }]);
    await act(async () => finish({ body: { data: {} } }));
    await settle();
    expect(dialog()).toBeNull();
    expect(toast()).toBe("blue is on sale again, 10 Aug – 30 Aug");
  });

  it("keeps the last day for days inside the harvest, names days staff closed, and cannot jump over another harvest", async () => {
    await openSeason([ended({ endDate: "2027-08-20", sale: { state: "NO_CAPACITY", missing: ["NO_CAPACITY"] }, closedDays: ["2027-08-12", "2027-08-24"], otherHarvests: [{ startDate: "2027-08-22", endDate: "2027-08-25", seasonName: "Late" }] })], { today: "2027-08-02" });
    await press("Sell again");
    await pressDays(AGAIN_DAYS, "2027-08-26");
    expect(saidIn(calendar(AGAIN_DAYS))).toBe("A harvest cannot jump over 22 Aug – 25 Aug. blue is in Late then.");
    await pressDays(AGAIN_DAYS, "2027-08-10", "2027-08-15");
    await type(field("Litres per day"), "20");
    expect(dialogText()).toContain("It stays one harvest, now 1 Jul – 20 Aug. 21 Jul – 9 Aug stay closed, because there are no litres. 12 August stays closed, because staff closed it in Availability.");
  });

  it("names no closed days when the new days start inside a selling period or right after it (#1288)", async () => {
    // Sold 5–20 July and planned until 10 August, whose last days staff closed. The first four days never had litres.
    await openSeason([ended({ endDate: "2027-08-20", sale: { state: "NO_OPEN_DAY", missing: ["NO_OPEN_DAY"] }, salePeriods: [{ startDate: "2027-07-05", endDate: "2027-08-10" }] })], { today: "2027-08-02" });
    await press("Sell again");
    await type(field("Litres per day"), "12");
    for (const [first, gap] of [["2027-08-08", ""], ["2027-08-11", ""], ["2027-08-12", "11 Aug stays closed"], ["2027-08-14", "11 Aug – 13 Aug stay closed"]]) {
      await pressDays(AGAIN_DAYS, first, "2027-08-18");
      expect(dialogText(), first).toContain("It stays one harvest, now 1 Jul – 20 Aug.");
      if (gap) expect(dialogText(), first).toContain(`${gap}, because there are no litres.`); else expect(dialogText(), first).not.toContain("no litres");
    }
  });

  it("names the days that get litres when weekdays leave out the chosen ends", async () => {
    await openSeason([ended()], { today: "2027-08-02" });
    await press("Sell again");
    // Saturday 7 to Sunday 29 August, Mon–Fri: the litres go on 9–27 August.
    await pressDays(AGAIN_DAYS, "2027-08-07", "2027-08-29");
    await type(field("Litres per day"), "10");
    await type(field("On"), "MON_FRI");
    expect(dialogText()).toContain("It stays one harvest, now 1 Jul – 27 Aug. 21 Jul – 8 Aug stay closed, because there are no litres.");
  });

  it("keeps the first day of a harvest that has not started", async () => {
    await openSeason([ended({ startDate: "2027-08-05", endDate: "2027-08-10", sale: { state: "NO_OPEN_DAY", missing: ["NO_OPEN_DAY"] }, salePeriods: [{ startDate: "2027-08-05", endDate: "2027-08-10" }] })], { today: "2027-08-02" });
    await press("Sell again");
    await pressDays(AGAIN_DAYS, "2027-08-03");
    expect(saidIn(calendar(AGAIN_DAYS))).toBe("3 August is before the harvest, which keeps its first day, 5 August.");
  });

  it("keeps the form and what was typed when the server refuses", async () => {
    await openSeason([ended()], { today: "2027-08-02" });
    await press("Sell again");
    await pressDays(AGAIN_DAYS, "2027-08-10", "2027-08-12");
    await type(field("Litres per day"), "5");
    instead = refuse("BELOW_RESERVED", { message: "Capacity for 10 August 2027 cannot be below reserved volume" });
    await submit();
    expect(dialogText()).toContain("Not saved. Capacity for 10 August 2027 cannot be below reserved volume");
    expect(chosenIn(calendar(AGAIN_DAYS))).toBe("10 Aug – 12 Aug 2027");
    expect(shownText(dialog()!.querySelector("button[type=submit]")!)).toBe("Sell on these days");
  });

  it("goes on with the new days and litres after somebody else changed the harvest, while it can still be sold again (#1287)", async () => {
    for (const [change, open] of [[{ notes: "Theirs" }, true], [{ status: "PAUSED" }, false]] as Array<[Partial<SeasonAssignment>, boolean]>) {
      await openSeason([ended()], { today: "2027-08-02" });
      await press("Sell again");
      await pressDays(AGAIN_DAYS, "2027-08-10", "2027-08-12");
      await type(field("Litres per day"), "5");
      instead = refuse("STALE_VERSION");
      await submit();
      shown = { ...shown, assignments: [ended({ ...change, version: 3 })] };
      instead = () => undefined;
      sent = [];
      await press("Load the latest version");
      if (open) await submit(); else expect(dialog()).toBeNull();
      expect(writes().map(({ body }) => body)).toMatchObject(open ? [{ dates: ["2027-08-10", "2027-08-11", "2027-08-12"], capacityMl: 5_000, expectedVersion: 3 }] : []);
    }
  });

  it("shows one harvest with its selling periods, in the bar and to screen readers", async () => {
    const periods = (...ranges: Array<[string, string]>) => ranges.map(([startDate, endDate]) => ({ startDate, endDate }));
    await openSeason([ended({ endDate: "2027-08-30", sale: { state: "ON_SALE", missing: [] }, salePeriods: periods(["2027-07-01", "2027-07-20"], ["2027-08-10", "2027-08-30"]) })], { today: "2027-08-02" });
    expect(bar().getAttribute("aria-label")).toBe("blue, Harvest 1 Jul – 30 Aug, On sale 1–20 Jul and 10–30 Aug, No target");
    expect(shownText(bar())).toBe("Harvest 1 Jul – 30 AugOn sale 1–20 Jul and 10–30 Aug");
    expect(bar().querySelectorAll(".ui-season-period")).toHaveLength(2);
    expect(text(".ui-season-key")).toBe("Selling period: days with litresNo litres: closed");
    await openSeason([ended({ endDate: "2027-09-30", salePeriods: periods(["2027-06-01", "2027-06-02"], ["2027-07-01", "2027-07-02"], ["2027-08-01", "2027-08-02"], ["2027-09-01", "2027-09-30"]) })], { today: "2027-08-02", season: { endDate: "2027-09-30" } });
    expect(bar().getAttribute("aria-label")).toBe("blue, Harvest 1 Jul – 30 Sept, On sale in 4 periods, No target");
    // One period, as before; no key while every day has litres.
    await openSeason([berry("blue", { salePeriods: periods(["2027-07-01", "2027-07-31"]) })]);
    expect(bar().getAttribute("aria-label")).toBe("blue, 1 Jul – 31 Jul, No target");
    expect(document.querySelector(".ui-season-key")).toBeNull();
  });

  it("puts Sell again first in the berry's menu on a phone", async () => {
    phone = true;
    await openSeason([ended()], { today: "2027-08-02" });
    expect(offersAgain()).toBe(false);
    expect((await offered("blue"))[0]).toBe("Sell again");
    await pick("blue", "Sell again");
    expect(dialog()!.querySelector("h2")!.textContent).toBe("Sell blue again");
  });
});

it("keeps the shape of the page while seasons load (#1118)", async () => {
  instead = () => new Promise(() => {});
  await open();
  const loading = () => { const found = document.querySelector(".ui-seasons [role=status]")!; return [shownText(found), found.querySelectorAll("i").length]; };
  expect(loading()).toEqual(["Loading the seasons", 3]);
  instead = (request) => request.path === "/api/admin/seasons" ? undefined : new Promise(() => {});
  list = [listed("s1")];
  await open();
  expect(loading()).toEqual(["Loading the season", 3]);
});

describe("the guided setup of a new season (#830)", () => {
  const option = (id: string, values: object = {}) => ({ id, nameFi: `${id}-fi`, nameEn: id, color: null, harvests: [] as object[], legacyReservations: [] as object[], saleGaps: [] as string[], ...values });
  const row = (name: string) => field(name).closest("fieldset")!;
  const steps = () => [...dialog()!.querySelectorAll(".ui-season-setup-steps li")].map((step) => `${step.textContent}${step.getAttribute("aria-current") ? " (now)" : ""}`);
  const julyDays = (year: number) => Array.from({ length: 31 }, (_, day) => `${year}-07-${String(day + 1).padStart(2, "0")}`);
  /** What the server answers for the setup: the season with the ID the form made, and a harvest per berry. */
  const saves = (request: Sent) => request.method === "POST"
    ? { status: 201, body: { data: { ...summer, id: request.body!.id, nameEn: request.body!.nameEn, status: "UPCOMING", version: 1, assignments: (request.body!.products as { productId: string; startDate: string; endDate: string }[]).map(({ productId, startDate, endDate }) => ({ id: `h-${productId}`, productId, startDate, endDate, status: "UPCOMING", version: 1 })) } } }
    : request.method === "PATCH" ? { body: { data: {} } } : undefined;

  it("copies the latest season that is not archived, berry by berry, and starts every berry (#1286)", async () => {
    list = [listed("Winter 2028", { archivedAt: "2028-03-01", startDate: "2028-01-01" }), { ...listed("s1"), ...summer, status: "COMPLETED" }];
    shown = { season: { ...summer, status: "COMPLETED" }, assignments: [
      berry("blue", { targetVolumeMl: 50_000, notes: "Lake side" }), berry("rasp"), berry("cloud"), berry("gone", { archivedAt: "2027-09-01" }),
    ] };
    // Raspberry's copied days now meet another harvest, and cloudberry's product is archived.
    options = [option("blue"), option("rasp", { harvests: [{ startDate: "2028-07-20", endDate: "2028-07-31", seasonName: "Other" }], saleGaps: ["NO_PACKAGE"] }), option("straw"), option("gone")];
    await open();
    await press("New season");
    expect(steps()).toEqual(["1. Name and days (now)", "2. Berries", "3. Check"]);
    expect(field("Copy Summer 2027").checked).toBe(true);
    expect([field("Name in Finnish").value, field("Name in English").value, chosenIn(calendar(SEASON_DAYS))]).toEqual(["Kesä 2028", "Summer 2028", "1 Jun – 31 Aug 2028"]);
    await submit();
    expect(dialogText()).toContain("Which berries do you sell?");
    expect(["blue", "rasp", "straw", "gone"].map((name) => field(name).checked)).toEqual([true, true, false, false]);
    expect(shownText(row("rasp"))).toContain("Its days were moved to fit the season.");
    expect(shownText(row("blue"))).not.toContain("moved");
    expect(dialogText()).toContain("Left out: cloud, its product is archived.");
    expect(field("Litres per day", row("blue")).value).toBe("");
    await type(field("Litres per day", row("blue")), "40");

    // Back loses nothing.
    await press("Back");
    await type(field("Name in English"), "Summer 2028 ");
    await submit();
    expect(field("Litres per day", row("blue")).value).toBe("40");
    await submit();
    expect(steps()).toEqual(["1. Name and days", "2. Berries", "3. Check (now)"]);
    expect(dialogText().replace(/\s/g, " ")).toContain("blue1 Jul – 31 Jul31 days40 L a day, every day31 days, 1 240 L in allWill be on sale");
    expect(dialogText()).toContain("rasp1 Jul – 19 Jul19 daysNo litresNot on sale yetNo litres are planned, it has no package.");
    expect(dialogText()).toContain("Start selling: customers can reserve blue at once");

    instead = saves;
    await press("Start selling");
    const [created, started] = writes();
    expect(created).toEqual({ path: "/api/admin/seasons", method: "POST", body: { id: expect.stringMatching(/^[0-9a-f-]{36}$/), nameFi: "Kesä 2028", nameEn: "Summer 2028", startDate: "2028-06-01", endDate: "2028-08-31", notes: null, sourceSeasonId: "s1", products: [
      { productId: "blue", startDate: "2028-07-01", endDate: "2028-07-31", targetVolumeMl: 50_000, notes: "Lake side", litres: { capacityMl: 40_000, dates: julyDays(2028) } },
      { productId: "rasp", startDate: "2028-07-01", endDate: "2028-07-19", targetVolumeMl: null, notes: null },
    ] } });
    expect(started).toEqual({ path: `/api/admin/seasons/${created.body!.id}`, method: "PATCH", body: { action: "status", status: "ACTIVE", expectedVersion: 1, harvests: ["h-blue", "h-rasp"].map((assignmentId) => ({ assignmentId, expectedVersion: 1 })) } });
    expect(dialog()).toBeNull();
    expect(toast()).toBe("Summer 2028 started. Cannot be ordered yet: rasp.");
    expect(window.location.search).toBe(`?open=${created.body!.id}`);
  });

  it("names what is missing at the field, and saves a season without berries for later", async () => {
    options = [option("blue")];
    await open();
    await press("New season");
    expect(dialog()!.querySelector("[role=radiogroup]")).toBeNull();
    await submit();
    expect(["Name in Finnish", "Name in English"].map((label) => errorOf(field(label)))).toEqual(["Write the name in Finnish.", "Write the name in English."]);
    expect(errorOf(dayStop(SEASON_DAYS))).toBe("Choose the first and the last day.");
    await type(field("Name in Finnish"), "Kesä");
    await type(field("Name in English"), "Summer");
    await pressDays(SEASON_DAYS, "2027-04-24", "2027-08-31");
    await submit();
    // A berry needs days; ticking it gives the whole season.
    await tick("blue");
    expect(nameOf(row("blue").querySelector("button[aria-expanded]")!)).toBe("blue, days 24 Apr – 31 Aug");
    await tick("blue");
    await submit();
    expect(dialogText()).toContain("No berries yet.");
    expect(buttons(dialog()).filter((name) => ["Start selling", "Save for later"].includes(name!))).toEqual(["Save for later"]);
    instead = saves;
    await submit();
    expect(writes()).toEqual([{ path: "/api/admin/seasons", method: "POST", body: expect.objectContaining({ products: [] }) }]);
    expect(toast()).toBe("Summer saved for later. It is not on sale yet.");
  });

  it("saves once on a double click, keeps the season when starting fails, and starts it again without saving it twice", async () => {
    options = [option("blue")];
    await open({ query: "?form=new&berry=blue" });
    expect(window.location.search).toBe("");
    await type(field("Name in Finnish"), "Kesä");
    await type(field("Name in English"), "Summer");
    await pressDays(SEASON_DAYS, "2027-06-01", "2027-06-30");
    await submit();
    expect(field("blue").checked).toBe(true);
    await type(field("Litres per day", row("blue")), "10");
    await submit();
    let finish = () => {};
    instead = (request) => request.method === "POST" ? new Promise((resolve) => { finish = () => resolve(saves(request)!); }) : request.method === "PATCH" ? { status: 503, body: { code: "UNAVAILABLE", message: "The database did not answer." } } : undefined;
    await submit();
    await submit();
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(writes()).toHaveLength(1);
    expect([...dialog()!.querySelectorAll("button")].find((button) => nameOf(button) === "Save for later")!.disabled).toBe(true);
    await act(async () => finish());
    await settle();
    expect(dialogText()).toContain("Summer is saved for later, but it did not start.");
    expect(dialogText()).toContain("The database did not answer.");
    expect(buttons(dialog())).not.toContain("Back");
    expect(buttons(dialog())).toContain("Close");
    instead = saves;
    await press("Start selling");
    expect(writes().map(({ method }) => method)).toEqual(["POST", "PATCH", "PATCH"]);
    expect(toast()).toBe("Summer started");
  });

  it("takes a refused berry back to its row with the reason, and explains a plan over the limit before saving", async () => {
    options = Array.from({ length: 21 }, (_, index) => option(`berry-${index}`));
    await open();
    await press("New season");
    await type(field("Name in Finnish"), "Kesä");
    await type(field("Name in English"), "Summer");
    await pressDays(SEASON_DAYS, "2027-06-01", "2027-06-30");
    await submit();
    for (let index = 0; index < 21; index += 1) await tick(`berry-${index}`);
    await submit();
    expect(dialogText()).toContain("Only 20 berries can be set up at once. Leave out 1, and add them on the season page afterwards.");
    expect(steps().at(-1)).toBe("3. Check");
    await tick("berry-20");
    await submit();
    instead = refuse("SEASON_WINDOW_CONFLICT", { fieldErrors: { startDate: "Overlaps Spring 2027" }, detail: { productId: "berry-3" } });
    await press("Save for later");
    expect(steps()[1]).toBe("2. Berries (now)");
    expect(dialogText()).toContain("Nothing was saved.");
    expect(shownText(row("berry-3"))).toContain("Overlaps Spring 2027");
    expect(shownText(row("berry-2"))).not.toContain("Overlaps");
    // The days other harvests hold are loaded again, and one Next is enough once the reason was seen.
    expect(sent.filter(({ path }) => path.includes("/product-options?")).length).toBe(2);
    await submit();
    expect(steps().at(-1)).toBe("3. Check (now)");
  });

  /** A new empty season named Summer, through step 1 to the berries. */
  async function nameSummer(startDate: string, endDate: string) {
    await press("New season");
    await type(field("Name in Finnish"), "Kesä");
    await type(field("Name in English"), "Summer");
    await pressDays(SEASON_DAYS, startDate, endDate);
    await submit();
  }

  it("puts the keyboard on the title of each step, so a second Enter starts nothing (#1285)", async () => {
    options = [option("blue")];
    await open();
    const onTitle = () => document.activeElement?.tagName === "H2" && document.activeElement.textContent;
    const enter = async () => { await act(async () => { (document.activeElement as HTMLElement).click(); }); await settle(); };
    const next = async (name: string) => { await act(async () => [...dialog()!.querySelectorAll("button")].find((item) => nameOf(item) === name)!.focus()); await enter(); };
    await press("New season");
    await next("Next: berries");
    expect(document.activeElement).toBe(field("Name in Finnish"));
    await type(field("Name in Finnish"), "Kesä");
    await type(field("Name in English"), "Summer");
    await pressDays(SEASON_DAYS, "2027-06-01", "2027-06-30");
    await next("Next: berries");
    expect(onTitle()).toBe("Which berries do you sell?");
    await tick("blue");
    await type(field("Litres per day", row("blue")), "10");
    dialog()!.querySelector(".ui-dialog-body")!.scrollTop = 300;
    instead = saves;
    await next("Next: check");
    expect(onTitle()).toBe("Check and start");
    expect(dialog()!.querySelector(".ui-dialog-body")!.scrollTop).toBe(0);
    await enter();
    expect(writes()).toEqual([]);
    await next("Back");
    expect(onTitle()).toBe("Which berries do you sell?");
  });

  it("opens at once while the list of seasons is loading, empty", async () => {
    instead = (request) => request.method === "GET" && request.path === "/api/admin/seasons" ? new Promise(() => {}) : undefined;
    await open();
    await press("New season");
    expect(dialogText()).toContain("Name in Finnish");
    expect(dialog()!.querySelector("[role=radiogroup]")).toBeNull();
  });

  it("sends the same season again after no answer, and says what an unknown result and a conflict mean", async () => {
    options = [option("blue")];
    await open();
    await nameSummer("2027-06-01", "2027-06-30");
    expect(dialog()!.querySelector("p.sr-only[role=status]")!.textContent).toBe("Step 2 of 3: Berries");
    await submit();
    instead = refuse("UNAVAILABLE", { correlationId: "c-1" }, 503);
    await press("Save for later");
    expect(dialogText()).toContain("It is not known if this was saved.");
    expect(dialogText()).toContain("The shop did not answer. Trying again is safe. (Reference: c-1)");
    expect(dialogText()).not.toContain("Nothing was saved.");
    // Back and forward again keeps the ID the form made.
    await press("Back");
    await submit();
    instead = refuse("IDEMPOTENCY_CONFLICT", { message: "This form already saved a season with other details." });
    await press("Save for later");
    expect(dialogText()).toContain("A season from this form is already saved.");
    instead = saves;
    await press("Save for later");
    const posts = writes().map(({ body }) => body);
    expect(posts).toHaveLength(3);
    expect(posts[1]).toEqual(posts[0]);
    expect(posts[2]).toEqual(posts[0]);
    expect(toast()).toBe("Summer saved for later. It is not on sale yet.");
  });

  it("closes as started when Start selling finds the season already on sale after a lost answer", async () => {
    options = [option("blue")];
    await open();
    await nameSummer("2027-06-01", "2027-06-30");
    await tick("blue");
    await type(field("Litres per day", row("blue")), "10");
    await submit();
    instead = (request) => request.method === "PATCH" ? { status: 503, body: { code: "UNAVAILABLE", message: "The database did not answer." } } : saves(request);
    await press("Start selling");
    // Somebody else changed it: not started, so it says why.
    const saved = { ...summer, nameFi: "Kesä", nameEn: "Summer" };
    shown = { season: { ...saved, status: "UPCOMING" }, assignments: [berry("blue", { id: "h-blue", status: "UPCOMING" })] };
    instead = (request) => request.method === "PATCH" ? { status: 409, body: { code: "STALE_VERSION", message: "Changed" } } : undefined;
    await press("Start selling");
    expect(dialogText()).toContain("is saved for later, but it did not start.");
    // The first start went through after all.
    shown = { season: { ...saved, status: "ACTIVE" }, assignments: [] };
    await press("Start selling");
    expect(dialog()).toBeNull();
    expect(toast()).toBe("Summer started");
  });

  /** Saves two berries with litres and is refused the start: somebody else changed the season in between (#1516). */
  async function refusedStart(code: string, season: Partial<SharedSeason>, harvests: SeasonAssignment[]) {
    options = [option("blue"), option("rasp")];
    await open();
    await nameSummer("2027-06-01", "2027-06-30");
    for (const name of ["blue", "rasp"]) { await tick(name); await type(field("Litres per day", row(name)), "10"); }
    await submit();
    shown = { season: { ...summer, nameFi: "Kesä", nameEn: "Summer", status: "UPCOMING", ...season }, assignments: harvests };
    instead = (request) => request.method === "PATCH" ? { status: 409, body: { code, message: "Refused", detail: { updatedBy: "Aino", changedFields: ["endDate"] } } } : saves(request);
    await press("Start selling");
  }
  /** A harvest as the season page reads it: saved, with its litres, and not started. */
  const savedBerry = (id: string, values: Partial<SeasonAssignment> = {}) => berry(id, { id: `h-${id}`, status: "UPCOMING", startDate: "2027-06-01", endDate: "2027-06-30", version: 3, plannedVolumeMl: 300_000, sale: { state: "SEASON_NOT_STARTED", missing: ["SEASON_NOT_STARTED", "HARVEST_NOT_STARTED"] }, ...values });
  const noLitres = { plannedVolumeMl: 0, sale: { state: "SEASON_NOT_STARTED" as const, missing: ["SEASON_NOT_STARTED" as const, "HARVEST_NOT_STARTED" as const, "NO_CAPACITY" as const] } };
  const checked = () => dialogText().replace(/\s/g, " ");

  it("shows what somebody else changed and starts it on the next press (#1516)", async () => {
    await refusedStart("STALE_VERSION", { version: 7, endDate: "2027-07-15" }, [savedBerry("blue", { endDate: "2027-07-15" }), savedBerry("rasp")]);
    expect(checked()).toContain("Aino changed last day. The list shows what is saved now.");
    expect(checked()).toContain("Summer / Kesä, 1 Jun – 15 Jul 2027");
    expect(checked()).toContain("blue1 Jun – 15 Jul45 days300 L plannedWill be on sale");
    sent = [];
    instead = saves;
    await press("Start selling");
    expect(writes().map(({ method, body }) => [method, body])).toEqual([["PATCH", { action: "status", status: "ACTIVE", expectedVersion: 7, harvests: [{ assignmentId: "h-blue", expectedVersion: 3 }, { assignmentId: "h-rasp", expectedVersion: 3 }] }]]);
    expect(toast()).toBe("Summer started");
  });

  it("starts without a berry that somebody else removed meanwhile (#1516)", async () => {
    await refusedStart("NOT_FOUND", {}, [savedBerry("blue")]);
    expect(checked()).toContain("Somebody else changed this season. The list shows what is saved now.");
    expect(checked()).not.toContain("rasp");
    sent = [];
    instead = saves;
    await press("Start selling");
    expect(writes()[0].body!.harvests).toEqual([{ assignmentId: "h-blue", expectedVersion: 3 }]);
  });

  it("shows the litres and what stops a sale as they are now (#1516)", async () => {
    await refusedStart("STALE_VERSION", {}, [savedBerry("blue"), savedBerry("rasp", noLitres)]);
    expect(checked()).toContain("rasp1 Jun – 30 Jun30 daysNo litresNot on sale yetNo litres are planned.");
    expect(checked()).toContain("Start selling: customers can reserve blue at once");
  });

  it("starts a berry that somebody else already started (#1516)", async () => {
    await refusedStart("STALE_VERSION", {}, [savedBerry("blue", { status: "ACTIVE" }), savedBerry("rasp")]);
    sent = [];
    instead = saves;
    await press("Start selling");
    expect(writes()[0].body!.harvests).toEqual(["h-blue", "h-rasp"].map((assignmentId) => ({ assignmentId, expectedVersion: 3 })));
  });

  it("asks staff to close when no berry with litres is left (#1516)", async () => {
    await refusedStart("NOT_FOUND", {}, [savedBerry("rasp", noLitres)]);
    expect(checked()).toContain("Close: the season waits on the Seasons page.");
    expect(checked()).not.toContain("Try Start selling again");
    expect(buttons(dialog())).toContain("Save for later");
  });

  it("does not start over a pause that somebody else chose (#1516)", async () => {
    for (const [season, harvests] of [[{ status: "PAUSED" }, [savedBerry("blue"), savedBerry("rasp")]], [{}, [savedBerry("blue", { status: "PAUSED" }), savedBerry("rasp")]]] as [Partial<SharedSeason>, SeasonAssignment[]][]) {
      await refusedStart("STALE_VERSION", season, harvests);
      expect(checked()).toContain("It was paused or completed meanwhile, so it cannot be started from here.");
      expect(buttons(dialog())).not.toContain("Start selling");
      expect(buttons(dialog())).not.toContain("Save for later");
      sent = [];
      await submit();
      expect(writes()).toEqual([]);
      await press("Close");
    }
  });

  it("moves a copied harvest by calendar year, also from 29 February, and to fit shorter season days", async () => {
    const winter = { ...summer, id: "w1", nameFi: "Talvi 2028", nameEn: "Winter 2028", startDate: "2028-01-01", endDate: "2028-03-31", status: "COMPLETED" as const };
    list = [{ ...listed("w1"), ...winter }];
    shown = { season: winter, assignments: [berry("blue", { startDate: "2028-02-10", endDate: "2028-02-29" })] };
    options = [option("blue")];
    await open();
    await press("New season");
    expect(chosenIn(calendar(SEASON_DAYS))).toBe("1 Jan – 31 Mar 2029");
    await submit();
    expect(nameOf(row("blue").querySelector("button[aria-expanded]")!)).toBe("blue, days 10 Feb – 28 Feb");
    expect(shownText(row("blue"))).not.toContain("moved");
    await press("Back");
    await pressDays(SEASON_DAYS, "2029-01-01", "2029-02-20");
    await submit();
    expect(shownText(row("blue"))).toContain("Its days were moved to fit the season.");
    await submit();
    instead = saves;
    await press("Save for later");
    expect((writes()[0].body!.products as object[])[0]).toMatchObject({ productId: "blue", startDate: "2029-02-10", endDate: "2029-02-20" });
  });

  it("moves both years of a winter's name (#1290)", async () => {
    for (const [name, copy] of [["Winter 2026–27", "Winter 2027–28"], ["Winter 2026-27", "Winter 2027-28"], ["Winter 2026/27", "Winter 2027/28"], ["Winter 1998–99", "Winter 1999–00"], ["Winter 2026–2027", "Winter 2027–2028"], ["Field 12, 2026", "Field 12, 2027"], ["Lot 2026-07", "Lot 2027-07"], ["Winter", "Winter"]]) {
      await openSeason([], { season: { status: "COMPLETED", nameEn: name, nameFi: name } });
      await press("New season");
      expect([field("Name in English").value, field("Name in Finnish").value], name).toEqual([copy, copy]);
    }
  });

  it("gives litres from today on in a season that began, and none to a berry whose days have passed", async () => {
    options = [option("blue"), option("rasp")];
    await open({ today: "2027-06-10" });
    await nameSummer("2027-06-03", "2027-06-30");
    await tick("blue");
    await type(field("Litres per day", row("blue")), "10");
    await tick("rasp");
    await press("rasp, days 3 Jun – 30 Jun");
    await pressDays("rasp days", "2027-06-03", "2027-06-08");
    await type(field("Litres per day", row("rasp")), "10");
    await submit();
    expect(shownText(row("rasp"))).toContain("These days have passed, so they get no litres.");
    await type(field("Litres per day", row("rasp")), "");
    await submit();
    instead = saves;
    await press("Start selling");
    const [blue, rasp] = writes()[0].body!.products as Array<{ litres?: { dates: string[] } }>;
    expect([blue.litres!.dates[0], blue.litres!.dates.length, rasp.litres]).toEqual(["2027-06-10", 21, undefined]);
    // As on the season page, a harvest that is over does not start.
    expect(writes()[1].body!.harvests).toEqual([{ assignmentId: "h-blue", expectedVersion: 1 }]);
    expect(toast()).toBe("Summer started");
  });

  it("opens the copy link of a berry with the season and the berry ticked", async () => {
    options = [option("blue"), option("straw")];
    await openSeason([berry("blue")], { season: { status: "COMPLETED" }, query: "?open=s1&form=copy&berry=straw" });
    expect(window.location.search).toBe("?open=s1");
    expect(field("Copy Summer 2027").checked).toBe(true);
    await submit();
    expect(["blue", "straw"].map((name) => field(name).checked)).toEqual([true, true]);
  });

  it("asks before closing with changes, and copies a chosen season from its own menu", async () => {
    await openSeason([berry("blue")], { season: { status: "COMPLETED" } });
    await pick("Summer 2027", "Copy to next year");
    expect(field("Copy Summer 2027").checked).toBe(true);
    await press("Close");
    expect(dialog()).toBeNull();
    await pick("Summer 2027", "Copy to next year");
    await type(field("Name in English"), "Summer next");
    await press("Close");
    expect(text()).toContain("Leave without saving?");
  });
});
