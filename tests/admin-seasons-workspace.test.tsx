// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams(window.location.search) }));

import { SeasonDetailView } from "@/app/admin/seasons/[id]/season-detail-view";
import { availabilityHref, nextYear, ordersHref, suggestHarvestDates, targetProgress, type SeasonAssignment, type SeasonTotals, type SharedSeason } from "@/app/admin/seasons/season-model";
import { SeasonsWorkspace } from "@/app/admin/seasons/seasons-workspace";

let container: HTMLDivElement;
let root: Root;
type Sent = { path: string; method: string; body: Record<string, unknown> | undefined };
let sent: Sent[];
let answer: (request: Sent) => { status?: number; body: unknown };

const season: SharedSeason = { id: "s1", nameFi: "Kesä 2027", nameEn: "Summer 2027", startDate: "2027-06-01", endDate: "2027-08-31", status: "ACTIVE", notes: null, version: 4, archivedAt: null };
const idle = { hasUnfinishedOrders: false, hasSales: false, hasOrders: false, orderCount: 0, plannedDays: 0 };
function berry(id: string, values: Partial<SeasonAssignment> = {}): SeasonAssignment {
  return { id: `a-${id}`, productId: id, product: { id, nameFi: id, nameEn: id }, startDate: "2027-07-01", endDate: "2027-07-31", status: "ACTIVE", effectiveStatus: "ACTIVE", sale: { state: "ON_SALE", missing: [] }, targetVolumeMl: null, notes: null, version: 2, archivedAt: null, usage: idle, ...values };
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  sent = [];
  push.mockReset();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (path, init) => {
    const request = { path: String(path), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined };
    sent.push(request);
    const { status = 200, body } = answer(request);
    return new Response(JSON.stringify(body), { status });
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const text = () => container.textContent ?? "";
const labels = (scope: ParentNode = container) => [...scope.querySelectorAll("button")].map((button) => button.textContent);
const dialog = () => container.querySelector<HTMLElement>("[role=alertdialog], [role=dialog]")!;
async function click(label: string, scope: ParentNode = container) {
  const button = [...scope.querySelectorAll("button")].find((candidate) => candidate.textContent === label);
  expect(button, label).toBeDefined();
  await act(async () => button!.click());
}
const menuItems = () => [...document.querySelectorAll<HTMLElement>("[role=menu] [role=menuitem], [role=menu] [role=separator]")];
const openMenu = (name: string) => act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label="More actions: ${name}"]`)!.click());
/** Picks an action from the More menu of the season or of one product. */
async function pick(name: string, label: string) {
  await openMenu(name);
  await act(async () => menuItems().find((item) => item.textContent === label)!.click());
}
async function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submitDialog() {
  await act(async () => { dialog().querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
}
const writes = () => sent.filter((request) => request.method !== "GET");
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
async function openDetail(assignments: SeasonAssignment[], options: { season?: Partial<SharedSeason>; canManage?: boolean; canPlanCapacity?: boolean; openComplete?: boolean; enforced?: boolean; moduleAccess?: Record<string, boolean>; write?: (request: Sent) => { status?: number; body: unknown } } = {}) {
  answer = (request) => request.method === "GET" ? { body: { data: { season: { ...season, ...options.season }, totals: totalsOf(assignments), assignments } } } : options.write?.(request) ?? { body: { data: {} } };
  await act(async () => root.render(createElement(SeasonDetailView, { seasonId: "s1", canManage: options.canManage ?? true, canPlanCapacity: options.canPlanCapacity ?? true, moduleAccess: options.moduleAccess ?? {}, enforced: options.enforced ?? true, today: "2027-05-01", openComplete: options.openComplete })));
}

describe("season list (#484)", () => {
  it("recovers from a failed load, and offers creating only to editors", async () => {
    let failing = true;
    answer = () => failing ? { status: 500, body: { message: "Database busy" } } : { body: { data: [{ ...season, productCount: 2, activeCount: 1, pausedCount: 1 }] } };
    await act(async () => root.render(createElement(SeasonsWorkspace, { canManage: false, canLinkOrders: false, enforced: false, today: "2027-07-01" })));
    expect(text()).toContain("Database busy");
    expect(text()).not.toContain("No seasons yet");

    failing = false;
    await click("Try again");
    expect(text()).toContain("Summer 2027 (Kesä 2027)");
    expect(text()).toContain("2 products: 1 active, 1 paused");
    expect(text()).toContain("Seasons do not control sales yet");
    expect(labels()).not.toContain("New season");
  });
});

describe("season tabs and progress (#790)", () => {
  const listed = (nameEn: string, values: object = {}) => ({ ...season, id: nameEn, nameFi: nameEn, nameEn, productCount: 3, activeCount: 3, pausedCount: 0, progress: null, ...values });
  const all = [listed("a", { status: "UPCOMING" }), listed("b"), listed("c", { status: "PAUSED" }), listed("d", { status: "COMPLETED" }), listed("e", { status: "COMPLETED", archivedAt: "2027-01-01" })];
  const list = async (rows: unknown[], search = "") => {
    window.history.replaceState(null, "", `/admin/seasons${search}`);
    answer = () => ({ body: { data: rows } });
    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(createElement(SeasonsWorkspace, { canManage: true, canLinkOrders: false, enforced: true, today: "2027-07-01" })));
  };
  const names = () => [...container.querySelectorAll("li h2")].map((heading) => heading.textContent);
  const tabs = () => [...container.querySelectorAll("nav[aria-label='Season status'] a")];
  afterEach(() => window.history.replaceState(null, "", "/"));

  it("shows the seasons of the tab in the address, and archived ones only under Archived", async () => {
    await list(all);
    expect(tabs().map((tab) => tab.textContent)).toEqual(["All", "Upcoming", "Active", "Paused", "Completed", "Archived"]);
    const shown: Record<string, unknown> = {};
    for (const [label, href] of tabs().map((tab) => [tab.textContent!, tab.getAttribute("href")!])) {
      await list(all, new URL(href, "http://localhost").search);
      expect(tabs().filter((tab) => tab.getAttribute("aria-current") === "page").map((tab) => tab.textContent)).toEqual([label]);
      shown[label] = names();
    }
    expect(shown).toEqual({ All: ["a", "b", "c", "d"], Upcoming: ["a"], Active: ["b"], Paused: ["c"], Completed: ["d"], Archived: ["e"] });
    await list(all, "?status=nonsense");
    expect(names()).toEqual(["a", "b", "c", "d"]);
  });

  it("says when a tab is empty, and offers no tabs before the first season", async () => {
    await list([all[1]], "?status=PAUSED");
    expect(text()).toContain("No paused seasons");
    await list([all[4]]);
    expect(text()).toContain("No open seasons");
    await list([]);
    expect(text()).toContain("No seasons yet");
    expect(tabs()).toEqual([]);
  });

  it("compares only products with a target, and shows nothing it was not sent", async () => {
    const progress = (targetCount: number, targetVolumeMl: number, fulfilledTowardsTargetMl: number) => ({ progress: { targetCount, targetVolumeMl, fulfilledTowardsTargetMl } });
    await list([listed("some", progress(2, 10_000, 12_000)), listed("one", progress(1, 60_000, 0)), listed("every", progress(3, 10_000, 9_999)), listed("none", progress(0, 0, 0)), listed("hidden"), listed("empty", { ...progress(0, 0, 0), productCount: 0 })]);
    const line = (name: string) => [...container.querySelectorAll("li")].find((item) => item.querySelector("h2")!.textContent === name)!.querySelectorAll("p")[1]?.textContent;
    expect(["some", "one", "every", "none", "hidden", "empty"].map(line)).toEqual(["Target progress: 120% of 10 L · 2 of 3 products have a target", "Target progress: 0% of 60 L · 1 of 3 products has a target", "Target progress: 99% of 10 L", "No targets yet", undefined, undefined]);
  });
});

describe("ended seasons and waiting orders (#828)", () => {
  const listed = (id: string, values: Partial<SharedSeason>) => ({ ...season, id, nameFi: id, nameEn: id, productCount: 0, activeCount: 0, pausedCount: 0, ...values });
  const list = async (rows: unknown[], { canManage = true, canLinkOrders = true, waiting = { body: { data: { waiting: 120 } } } as { status?: number; body: unknown } } = {}) => {
    answer = (request) => request.path.endsWith("/count") ? waiting : { body: { data: rows } };
    await act(async () => root.render(createElement(SeasonsWorkspace, { canManage, canLinkOrders, enforced: true, today: "2027-07-01" })));
  };
  const row = (name: string) => [...container.querySelectorAll("li")].find((item) => item.querySelector("h2")?.textContent === name)!;
  const completeLink = (name: string) => row(name).querySelector("a[href*='complete=1']");

  it("marks every season past its last day that nobody completed, and links to completing it", async () => {
    await list([listed("yesterday", { endDate: "2027-06-30" }), listed("today", { endDate: "2027-07-01" }), listed("upcoming", { endDate: "2027-06-30", status: "UPCOMING" }), listed("done", { endDate: "2027-06-30", status: "COMPLETED" })]);
    expect(["yesterday", "today", "upcoming", "done"].map((name) => row(name).querySelector(".status-pill")!.textContent)).toEqual(["Ended 30 Jun 2027", "Active", "Ended 30 Jun 2027", "Completed"]);
    expect(["yesterday", "today", "upcoming", "done"].map((name) => Boolean(completeLink(name)))).toEqual([true, false, true, false]);
    await list([listed("yesterday", { endDate: "2027-06-30" })], { canManage: false });
    expect(completeLink("yesterday")).toBeNull();
  });

  it("shows how many orders wait only to staff who may review them, and none when it cannot tell", async () => {
    const review = () => container.querySelector("a[href='/admin/seasons/reconciliation']")?.textContent;
    await list([]);
    expect(review()).toBe("Review orders (120)");
    await act(async () => root.unmount());
    root = createRoot(container);
    await list([listed("a", {})], { waiting: { status: 500, body: {} } });
    expect(review()).toBe("Review orders");
    expect(row("a")).toBeDefined();
    await act(async () => root.unmount());
    root = createRoot(container);
    sent = [];
    await list([], { canLinkOrders: false });
    expect(review()).toBeUndefined();
    expect(sent.map((request) => request.path)).toEqual(["/api/admin/seasons"]);
  });

  it("offers completing first on the page of an ended season, and opens it from the list with what blocks it", async () => {
    window.history.replaceState(null, "", "/admin/seasons/s1?complete=1");
    const open = berry("blue", { usage: { ...idle, hasUnfinishedOrders: true, hasOrders: true, hasSales: true } });
    await openDetail([open], { season: { endDate: "2027-04-30" }, openComplete: true });
    expect(text()).toContain("This season has ended. Its last day was 30 Apr 2027, and it is still active.");
    expect(labels(container.querySelector("[aria-label='Season actions']")!).slice(0, 2)).toEqual(["Edit season", "Complete season"]);
    expect(dialog().textContent).toContain("Complete this season?");
    expect(dialog().textContent).toContain("blue: ");
    expect(writes()).toEqual([]);
    await click("Cancel", dialog());
    expect(window.location.search).toBe("");
  });

  it("opens nothing for a season someone completed meanwhile, or for a reader", async () => {
    await openDetail([], { season: { status: "COMPLETED", endDate: "2027-04-30" }, openComplete: true });
    expect(dialog()).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(container);
    await openDetail([], { season: { endDate: "2027-04-30" }, openComplete: true, canManage: false });
    expect(dialog()).toBeNull();
  });
});

describe("season detail (#484)", () => {
  it("keeps a separately paused product paused when the season resumes", async () => {
    await openDetail([berry("blue", { effectiveStatus: "PAUSED" }), berry("rasp", { status: "PAUSED", effectiveStatus: "PAUSED" })], { season: { status: "PAUSED" } });

    await click("Resume season");
    expect(dialog().textContent).toContain("Already active: blue.");
    expect(dialog().querySelector<HTMLInputElement>("input[type=checkbox]")!.checked).toBe(false);
    await click("Resume season", dialog());
    expect(writes()).toEqual([{ path: "/api/admin/seasons/s1", method: "PATCH", body: { action: "status", status: "ACTIVE", expectedVersion: 4 } }]);
  });

  it("asks for a reason before pausing the season, and keeps the dialog open when it is refused (#779)", async () => {
    let refused = true;
    await openDetail([berry("blue"), berry("rasp", { status: "PAUSED", effectiveStatus: "PAUSED", pauseReason: "Frost" })], { write: () => refused ? { status: 422, body: { code: "VALIDATION_ERROR", message: "Give a reason for the pause", fieldErrors: { reason: "Write 2 to 500 characters" } } } : { body: { data: {} } } });
    expect(text()).toContain("Harvest paused: Frost");
    const open = [...container.querySelectorAll("button")].find((button) => button.textContent === "Pause season")!;
    open.focus();
    await click("Pause season");
    expect(dialog().textContent).toContain("blue: pauses with the season");
    expect(dialog().textContent).toContain("rasp: own status stays paused");
    await click("Cancel", dialog());
    expect(document.activeElement).toBe(open);
    expect(writes()).toEqual([]);

    await click("Pause season");
    const reason = dialog().querySelector("textarea")!;
    expect(dialog().querySelector(`label[for="${reason.id}"]`)?.textContent).toBe("Reason for the pause");
    await submitDialog();
    expect(reason.getAttribute("aria-invalid")).toBe("true");
    expect(dialog().textContent).toContain("Write 2 to 500 characters");
    refused = false;
    await type(reason, " Van broken ");
    await submitDialog();
    expect(writes().at(-1)).toEqual({ path: "/api/admin/seasons/s1", method: "PATCH", body: { action: "status", status: "PAUSED", reason: "Van broken", expectedVersion: 4 } });
    expect(text()).toContain("Season paused.");
  });

  it("asks for a reason in the harvest form only when its status changes to paused (#779)", async () => {
    await openDetail([berry("blue"), berry("rasp", { status: "PAUSED", effectiveStatus: "PAUSED" })]);
    const reasonLabel = () => dialog().textContent!.includes("Reason for the pause");
    const choose = (status: string) => act(async () => { const select = dialog().querySelector("select")!; select.value = status; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await click("Edit harvest", container.querySelectorAll("li")[1]);
    expect(reasonLabel()).toBe(false);
    await click("Cancel", dialog());
    await click("Edit harvest");
    expect(reasonLabel()).toBe(false);
    await choose("PAUSED");
    await type([...dialog().querySelectorAll("textarea")].at(-1)!, "Heavy rain");
    await submitDialog();
    await click("Edit harvest");
    await choose("COMPLETED");
    await submitDialog();
    expect(writes().map((write) => [write.body?.status, write.body?.reason])).toEqual([["PAUSED", "Heavy rain"], ["COMPLETED", undefined]]);
  });

  it("names the products that block completing, archiving and deleting, and sends nothing", async () => {
    const products = [berry("blue", { usage: { ...idle, hasUnfinishedOrders: true, hasOrders: true } }), berry("rasp", { status: "COMPLETED" })];
    await openDetail(products);
    await pick("Season", "Complete season");
    expect(dialog().textContent).toContain("blue: Has unfinished orders");
    expect(dialog().textContent).not.toContain("rasp");
    expect(labels(dialog())).toEqual(["Cancel"]);
    await click("Cancel", dialog());
    await pick("Season", "Delete season");
    expect(dialog().textContent).toContain("complete and archive it instead");
    expect(labels(dialog())).toEqual(["Cancel"]);
    await click("Cancel", dialog());

    await act(async () => root.unmount());
    root = createRoot(container);
    await openDetail([berry("blue"), berry("rasp", { status: "COMPLETED" })], { season: { status: "COMPLETED" } });
    await pick("Season", "Archive season");
    expect(dialog().textContent).toContain("blue: Harvest is active, not completed");
    expect(labels(dialog())).toEqual(["Cancel"]);
    expect(writes()).toEqual([]);
  });

  it("warns before archiving a harvest that the sale dates can move, and still says what blocks it (#835)", async () => {
    await openDetail([berry("blue", { usage: { ...idle, hasUnfinishedOrders: true, hasOrders: true, orderCount: 1 } })], { enforced: false });
    await pick("blue", "Archive harvest");
    expect(dialog().textContent).toContain("this can change the dates a product sells on");
    expect(dialog().textContent).toContain("Finish or cancel its open orders first.");
    expect(labels(dialog())).toEqual(["Cancel"]);
  });

  it("offers archiving instead of removing a product that has orders or capacity", async () => {
    await openDetail([berry("blue", { usage: { ...idle, hasOrders: true, orderCount: 3, plannedDays: 1 } }), berry("rasp", { usage: { ...idle, hasOrders: true, orderCount: null, plannedDays: 4 } })]);
    await pick("blue", "Remove from season");
    expect(dialog().textContent).toContain("It has 3 orders and 1 day with planned or reserved litres, so");
    await click("Cancel", dialog());
    await pick("rasp", "Remove from season");
    expect(dialog().textContent).toContain("It has orders and 4 days with planned or reserved litres, so");
    expect(labels(dialog())).toEqual(["Cancel"]);
  });

  it("does not overwrite someone else's change: it says so and loads the latest", async () => {
    await openDetail([berry("blue", { status: "PAUSED", effectiveStatus: "PAUSED" })], { write: () => ({ status: 409, body: { code: "STALE_VERSION", message: "Harvest season changed" } }) });
    await click("Edit harvest");
    await submitDialog();
    expect(dialog().textContent).toContain("Someone else changed this");
    const reads = sent.filter((request) => request.method === "GET").length;
    await click("Load latest version", dialog());
    expect(dialog()).toBeNull();
    expect(sent.filter((request) => request.method === "GET")).toHaveLength(reads + 1);

    await click("Resume harvest");
    expect(text()).toContain("nothing was saved");
  });

  it("keeps the typed values and marks the date when harvest dates conflict", async () => {
    await openDetail([berry("blue")], { write: () => ({ status: 409, body: { code: "SEASON_WINDOW_CONFLICT", message: "Harvest dates overlap another harvest window of this product", fieldErrors: { startDate: "Overlaps 2027-07-20 to 2027-08-10" } } }) });
    await click("Edit harvest");
    await submitDialog();
    const start = dialog().querySelector<HTMLInputElement>("input[type=date]")!;
    // Correcting the date must not send focus back to the error.
    start.focus();
    await type(start, "2027-07-02");
    expect(document.activeElement).toBe(start);
    expect(start.value).toBe("2027-07-02");
    expect(start.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(start.getAttribute("aria-describedby")!)?.textContent).toBe("Overlaps 2027-07-20 to 2027-08-10");
  });

  it("asks for the latest version when the harvest was removed or replaced meanwhile (#761)", async () => {
    await openDetail([berry("blue")]);
    answer = (request) => request.method === "GET" ? { body: { data: { season, totals: totalsOf([]), assignments: [] } } } : { status: 404, body: { code: "NOT_FOUND", message: "Harvest season not found" } };
    await click("Edit harvest");
    await submitDialog();
    expect(dialog().textContent).toContain("Load the latest version before you save.");
  });

  it("never pairs an open form's old values with a newer version", async () => {
    let version = 2;
    let releaseToggle = () => {};
    await openDetail([]);
    const respond = (request: Sent) => request.method === "GET" ? { body: { data: { season, totals: totalsOf([]), assignments: [berry("blue", { version, status: "PAUSED", effectiveStatus: "PAUSED" })] } } } : request.body?.targetVolumeMl === undefined ? { body: { data: {} } } : { status: 409, body: { code: "STALE_VERSION", message: "Harvest season changed" } };
    answer = respond;
    await act(async () => root.render(createElement(SeasonDetailView, { key: "again", seasonId: "s1", canManage: true, canPlanCapacity: true, moduleAccess: {}, enforced: true, today: "2027-05-01" })));
    const send = vi.mocked(globalThis.fetch).getMockImplementation()!;
    vi.mocked(globalThis.fetch).mockImplementation(async (path, init) => {
      if (init?.method === "PATCH" && String(init.body).includes('"ACTIVE"')) await new Promise<void>((resolve) => { releaseToggle = resolve; });
      return send(path, init);
    });
    await click("Resume harvest");
    await click("Edit harvest");
    version = 3;
    await act(async () => { releaseToggle(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    // The finished resume reloaded the page behind the form, without closing it.
    expect(text()).toContain("blue is now active.");
    await submitDialog();
    expect(writes().map((write) => write.body)).toMatchObject([{ status: "ACTIVE", assignmentId: "a-blue", expectedVersion: 2 }, { status: "PAUSED", assignmentId: "a-blue", expectedVersion: 2 }]);
    expect(dialog().textContent).toContain("Someone else changed this");
  });

  it("saves once and stays open while a save is running", async () => {
    await openDetail([]);
    answer = () => ({ body: { data: { season: { ...season, id: "copy" }, totals: totalsOf([]), assignments: [] } } });
    await pick("Season", "Duplicate season");
    let release = () => {};
    const send = vi.mocked(globalThis.fetch).getMockImplementation()!;
    vi.mocked(globalThis.fetch).mockImplementationOnce(async (path, init) => { await new Promise<void>((resolve) => { release = resolve; }); return send(path, init); });
    await submitDialog();
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(dialog()).not.toBeNull();
    await act(async () => { release(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(push).toHaveBeenCalledWith("/admin/seasons/copy");
    // The next page is still loading: a second submit must not create a second season.
    await submitDialog();
    expect(writes()).toHaveLength(1);
  });

  it("offers what to copy when duplicating, and no targets without products (#788)", async () => {
    await openDetail([berry("blue")]);
    answer = () => ({ body: { data: { season: { ...season, id: "copy" }, assignments: [] } } });
    await pick("Season", "Duplicate season");
    const choice = (label: string) => [...dialog().querySelectorAll("label")].find((candidate) => candidate.textContent === label)!.querySelector("input")!;
    const state = () => ["Copy products", "Copy their targets"].map(choice).map(({ checked, disabled }) => ({ checked, disabled }));
    expect(state()).toEqual([{ checked: true, disabled: false }, { checked: true, disabled: false }]);
    await act(async () => choice("Copy products").click());
    expect(state()).toEqual([{ checked: false, disabled: false }, { checked: false, disabled: true }]);
    await submitDialog();
    expect(writes()[0]!.body).toMatchObject({ action: "clone", copyProducts: false, copyTargets: false });
  });

  it("names the products that stop a change of season dates", async () => {
    await openDetail([berry("blue"), berry("rasp")], { write: () => ({ status: 409, body: { code: "SEASON_WINDOW_CONFLICT", message: "Season dates would exclude product harvest dates. Change those first.", detail: { productIds: ["rasp"] } } }) });
    await click("Edit season");
    await submitDialog();
    expect(dialog().textContent).toContain("rasp: Season dates would exclude");
  });

  it("saves new dates for the harvests a moved season leaves out, and only those (#710)", async () => {
    let refuse = true;
    await openDetail([berry("blue", { startDate: "2027-06-01", endDate: "2027-08-31" }), berry("rasp", { startDate: "2027-06-10" }), berry("fits"), berry("old", { startDate: "2027-06-01", archivedAt: "2027-01-01" })], {
      write: () => refuse ? { status: 409, body: { code: "SEASON_WINDOW_CONFLICT", message: "Harvest dates overlap another harvest window of this product", fieldErrors: { "harvests.a-rasp.startDate": "Overlaps July" }, detail: { productId: "rasp" } } } : { body: { data: {} } },
    });
    await click("Edit season");
    const dates = () => [...dialog().querySelectorAll<HTMLInputElement>("input[type=date]")];
    const products = () => [...dialog().querySelectorAll("legend")].map((legend) => legend.textContent);
    expect(products()).toEqual([]);
    await type(dates()[0], "2027-07-01");
    await type(dates()[1], "2027-09-30");
    expect(products()).toEqual(["blue", "rasp"]);
    expect(dates().slice(2).map((input) => input.value)).toEqual(["2027-07-01", "2027-09-30", "2027-07-10", "2027-08-30"]);

    await type(dates()[4], "2027-07-20");
    // Untouched dates keep following the season; typed ones stay. A half-typed year must not break the form.
    await type(dates()[1], "12027-09-30");
    expect(products()).toEqual([]);
    await type(dates()[1], "2027-08-15");
    expect(dates().slice(2).map((input) => input.value)).toEqual(["2027-07-01", "2027-08-15", "2027-07-20", "2027-08-15"]);
    await type(dates()[1], "2027-09-30");
    await submitDialog();
    expect(dialog().textContent).toContain("rasp: Harvest dates overlap");
    expect(dates()[4].value).toBe("2027-07-20");
    expect(dates().map((input) => input.getAttribute("aria-invalid"))).toEqual(["false", "false", "false", "false", "true", "false"]);

    refuse = false;
    await submitDialog();
    expect(writes().at(-1)?.body).toMatchObject({ action: "update", expectedVersion: 4, startDate: "2027-07-01", endDate: "2027-09-30", harvests: [
      { assignmentId: "a-blue", startDate: "2027-07-01", endDate: "2027-09-30", expectedVersion: 2 },
      { assignmentId: "a-rasp", startDate: "2027-07-20", endDate: "2027-08-30", expectedVersion: 2 },
    ] });
    expect(text()).toContain("Season saved with new dates for 2 harvests.");
  });

  it("offers the latest version when a harvest the form does not show stops the new dates (#710)", async () => {
    const conflict = { code: "SEASON_WINDOW_CONFLICT", message: "Archived harvest dates are kept", detail: { assignmentIds: ["a-blue"], productIds: ["blue"] } };
    let detail = { assignmentIds: ["added-later"], productIds: ["new"] };
    await openDetail([berry("blue", { archivedAt: "2027-01-01" })], { write: () => ({ status: 409, body: { ...conflict, detail } }) });
    await click("Edit season");
    await submitDialog();
    expect(labels(dialog())).toContain("Load latest version");

    // A known archived harvest is a real refusal; reloading would not help.
    detail = conflict.detail;
    await submitDialog();
    expect(dialog().textContent).toContain("blue: Archived harvest dates");
    expect(labels(dialog())).not.toContain("Load latest version");
  });

  it("suggests harvest dates that always fit the season (#710)", () => {
    const from = { startDate: "2027-06-01", endDate: "2027-08-31" };
    expect(suggestHarvestDates(from, { startDate: "2027-06-01", endDate: "2027-07-31" }, { startDate: "2027-07-10", endDate: "2027-08-20" })).toEqual({ startDate: "2027-07-10", endDate: "2027-07-31" });
    // Shortened to before the harvest starts: nothing of it is left to keep.
    expect(suggestHarvestDates(from, { startDate: "2027-06-01", endDate: "2027-06-30" }, { startDate: "2027-07-10", endDate: "2027-08-20" })).toEqual({ startDate: "2027-06-01", endDate: "2027-06-30" });
  });

  describe("adding products (#826)", () => {
    const winter = { startDate: "2027-05-20", endDate: "2027-06-10", label: "Spring 2027 (Kevät 2027), 20 May 2027 – 10 Jun 2027" };
    const option = (id: string, harvests: object[] = []) => ({ id, nameFi: `${id}-fi`, nameEn: id, harvests });
    const boxes = () => [...dialog().querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
    const row = (index: number) => dialog().querySelectorAll("fieldset")[index];
    const dates = (index: number) => [...row(index).querySelectorAll<HTMLInputElement>("input[type=date]")];
    async function openAdd(options: object[], refuse: () => object | undefined = () => undefined) {
      await openDetail([berry("blue")]);
      answer = (request) => {
        if (request.path === "/api/admin/seasons/s1/product-options") return { body: { data: options } };
        const refusal = request.method === "POST" && refuse();
        if (refusal) return { status: 409, body: refusal };
        return { body: { data: { season, totals: totalsOf([]), assignments: [berry("blue")] } } };
      };
      await click("Add products");
    }

    it("adds several products together, and after a refusal keeps them all with one reason", async () => {
      let conflict: object | undefined = { code: "SEASON_WINDOW_CONFLICT", message: "Harvest dates overlap another harvest window of this product", fieldErrors: { startDate: `Overlaps ${winter.label}` }, detail: { productId: "straw" } };
      await openAdd([option("rasp"), option("straw"), option("cloud")], () => conflict);
      await act(async () => boxes()[0].click());
      await act(async () => boxes()[1].click());
      expect(dialog().textContent).toContain("2 of 3 chosen");
      await submitDialog();
      expect(dialog().textContent).toContain("Nothing was added");
      expect(boxes().map((box) => box.checked)).toEqual([true, true, false]);
      expect(row(0).textContent).not.toContain("Overlaps");
      expect(row(1).textContent!.match(/overlap/gi)).toHaveLength(1);
      expect(row(1).textContent).toContain(`Overlaps ${winter.label}`);
      // The reason was about the old dates.
      await type(dates(1)[0], "2027-06-11");
      expect(row(1).textContent).not.toContain("Overlaps");
      conflict = undefined;
      await submitDialog();
      const items = writes().map(({ path, body }) => [path, (body?.items as Array<Record<string, unknown>>).map(({ productId, startDate, status }) => [productId, startDate, status])]);
      expect(items).toEqual([
        ["/api/admin/seasons/s1/products", [["rasp", "2027-06-01", "UPCOMING"], ["straw", "2027-06-01", "UPCOMING"]]],
        ["/api/admin/seasons/s1/products", [["rasp", "2027-06-01", "UPCOMING"], ["straw", "2027-06-11", "UPCOMING"]]],
      ]);
      expect(text()).toContain("2 products added.");
    });

    it("shows an overlap before saving, until the dates no longer share a day", async () => {
      await openAdd([option("rasp", [winter])]);
      expect(dialog().textContent).not.toContain("Overlaps");
      await act(async () => boxes()[0].click());
      expect(row(0).textContent).toContain("Overlaps Spring 2027 (Kevät 2027), 20 May 2027 – 10 Jun 2027");
      expect(dates(0)[0].getAttribute("aria-invalid")).toBe("true");
      await type(dates(0)[0], "2027-06-10");
      expect(row(0).textContent).toContain("Overlaps");
      await type(dates(0)[0], "2027-06-11");
      expect(row(0).textContent).not.toContain("Overlaps");
      expect(writes()).toEqual([]);
    });

    it("keeps target, status and notes behind More options, and starts only as upcoming or active", async () => {
      await openAdd([option("rasp")]);
      await act(async () => boxes()[0].click());
      const more = row(0).querySelector("details")!;
      expect(more.open).toBe(false);
      expect([...more.querySelectorAll("option")].map((item) => item.textContent)).toEqual(["Upcoming", "Active"]);
      // The browser refuses the target; hidden, nobody would see why the form does not save.
      await act(async () => more.querySelector("input")!.dispatchEvent(new Event("invalid", { cancelable: true })));
      expect(more.open).toBe(true);
    });
  });

  it("shows no actions to a reader, and only links to modules they can open", async () => {
    await openDetail([berry("blue", { usage: null })], { canManage: false, moduleAccess: { orders: false, availability: true } });
    expect(labels()).toEqual([]);
    expect([...container.querySelectorAll("a")].map((link) => link.textContent)).toEqual(["← Seasons", "Availability"]);
  });

  it("freezes an archived season except for archiving its harvests", async () => {
    await openDetail([berry("blue", { status: "COMPLETED", effectiveStatus: "ARCHIVED" })], { season: { status: "COMPLETED", archivedAt: "2027-09-01" } });
    expect(labels()).toEqual(["Duplicate season", "Archive harvest"]);
  });
});

describe("season page actions (#827)", () => {
  const offered = async (name: string) => { await openMenu(name); const found = menuItems().map((item) => item.getAttribute("role") === "separator" ? "—" : item.textContent); await openMenu(name); return found; };
  const direct = (name: string) => labels(container.querySelector(`[role=group][aria-label="${name} actions"]`)!);

  it("shows two actions at most, the rest in a menu with the destructive ones apart", async () => {
    await openDetail([berry("blue")]);
    expect(direct("Season")).toEqual(["Edit season", "Pause season", "More"]);
    expect(await offered("Season")).toEqual(["Duplicate season", "Complete season", "—", "Delete season"]);
    expect(direct("blue")).toEqual(["Edit harvest", "Pause harvest", "More"]);
    expect(await offered("blue")).toEqual(["Archive harvest", "Remove from season"]);
  });

  it("leaves out what cannot work: deleting a season, or removing a product, that has sales", async () => {
    await openDetail([berry("blue", { usage: { ...idle, hasSales: true, hasOrders: true } }), berry("rasp")], { season: { status: "COMPLETED" } });
    expect(await offered("Season")).toEqual(["Duplicate season", "—", "Archive season"]);
    expect(await offered("blue")).toEqual(["Archive harvest"]);
    expect(await offered("rasp")).toEqual(["Archive harvest", "Remove from season"]);
  });

  it("works by keyboard and gives the focus back to the menu button", async () => {
    await openDetail([berry("blue")]);
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="More actions: Season"]')!;
    const press = (key: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
    await openMenu("Season");
    const at = [document.activeElement!.textContent];
    for (const key of ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp", "Home", "End"]) { await press(key); at.push(document.activeElement!.textContent); }
    expect(at).toEqual(["Duplicate season", "Complete season", "Delete season", "Duplicate season", "Delete season", "Duplicate season", "Delete season"]);
    await press("Escape");
    expect(menuItems()).toEqual([]);
    expect(document.activeElement).toBe(button);
    await pick("Season", "Complete season");
    await click("Cancel", dialog());
    expect(document.activeElement).toBe(button);
  });

  it.each([["UPCOMING", "Activate", "activated"], ["PAUSED", "Resume", "resumed"], ["COMPLETED", "Reopen", "reopened"]] as const)("starts a season that is %s with one word: %s", async (status, verb, done) => {
    await openDetail([], { season: { status } });
    await click(`${verb} season`);
    expect(dialog().textContent).toContain(`${verb} this season?`);
    await click(`${verb} season`, dialog());
    expect(text()).toContain(`Season ${done}.`);
  });

  it("shows a wrong date order at the last day, in the words of its label, until it is corrected", async () => {
    await openDetail([berry("blue")]);
    const wrongAt = (label: string) => { const field = [...dialog().querySelectorAll("label")].find((item) => item.textContent === label)!; const input = document.getElementById(field.htmlFor) as HTMLInputElement; return { input, error: document.getElementById(`${input.id}-error`)?.textContent }; };
    for (const [open, last, message] of [[() => click("Edit season"), "Last day", "The last day cannot be before the first day"], [() => pick("Season", "Duplicate season"), "Last day", "The last day cannot be before the first day"], [() => click("Edit harvest"), "Last harvest day", "The last harvest day cannot be before the first harvest day"]] as const) {
      await open();
      const { input } = wrongAt(last);
      const right = input.value;
      await type(input, "2026-01-01");
      expect(wrongAt(last).error).toBe(message);
      expect(input.value < input.min).toBe(true);
      await type(input, right);
      expect(wrongAt(last).error).toBeUndefined();
      await click("Cancel", dialog());
    }
  });
});

describe("what a product still needs (#820)", () => {
  const card = (index = 0) => container.querySelectorAll<HTMLElement>("ul[aria-label='Products in this season'] > li")[index];
  const badges = () => [...container.querySelectorAll("ul[aria-label='Products in this season'] .status-pill")].map((item) => item.textContent);
  const steps = (index = 0) => [...card(index).querySelectorAll("ol > li")].map((item) => [item.querySelector("span")!.textContent, item.querySelector("button, a")?.textContent ?? null]);
  const setup = berry("rasp", { status: "UPCOMING", effectiveStatus: "UPCOMING", sale: { state: "SEASON_NOT_STARTED", missing: ["SEASON_NOT_STARTED", "HARVEST_NOT_STARTED", "NO_CAPACITY", "PRODUCT_INACTIVE"] } });

  it("shows one state per product and a button for each step the viewer may do", async () => {
    await openDetail([setup, berry("blue", { plannedVolumeMl: 80_000, lastPlannedDate: "2027-07-20", reservedVolumeMl: 5000 })], { season: { status: "UPCOMING" } });
    expect(badges()).toEqual(["Not started", "On sale"]);
    expect(steps()).toEqual([["The season is not active", "Activate season"], ["Its harvest is not active", "Activate harvest"], ["No capacity planned", "Plan capacity"], ["The product is inactive", null]]);
    expect(steps(1)).toEqual([]);
    expect(card().querySelector("ol a")!.getAttribute("href")).toBe("/admin/availability?view=WEEK&productId=rasp&startDate=2027-07-01&sharedSeasonId=s1");
    expect(labels(card()).filter((label) => label === "Activate harvest")).toHaveLength(1);
    expect(card(1).textContent).toContain("Planned80 L");
    expect(card(1).textContent).toContain("Last planned day20 Jul 2027");

    await click("Activate season", card());
    expect(dialog().textContent).toContain("Activate this season?");
    await click("Cancel", dialog());
    await click("Activate harvest", card());
    expect(writes()).toEqual([{ path: "/api/admin/seasons/s1/products/rasp", method: "PATCH", body: { action: "update", status: "ACTIVE", assignmentId: "a-rasp", expectedVersion: 2 } }]);
  });

  it("shows readers the steps without buttons, and plans only for staff who may", async () => {
    await openDetail([setup], { season: { status: "UPCOMING" }, canManage: false, canPlanCapacity: false });
    expect(steps().map(([, action]) => action)).toEqual([null, null, null, null]);
    await act(async () => root.unmount());
    root = createRoot(container);
    await openDetail([setup], { season: { status: "UPCOMING" }, canPlanCapacity: false });
    expect(steps().map(([, action]) => action)).toEqual(["Activate season", "Activate harvest", null, null]);
  });

  it("says after activating the season which products still cannot be ordered, from the reloaded state", async () => {
    let saved = false;
    await openDetail([setup], { season: { status: "UPCOMING" } });
    answer = (request) => {
      if (request.method !== "GET") { saved = true; return { body: { data: {} } }; }
      const assignments = [saved ? berry("rasp", { sale: { state: "NO_CAPACITY", missing: ["NO_CAPACITY", "NO_PACKAGE"] } }) : setup, berry("blue"), berry("old", { sale: { state: "ENDED", missing: [] } })];
      return { body: { data: { season, totals: totalsOf(assignments), assignments } } };
    };
    await click("Activate season");
    await click("Activate season", dialog());
    expect(container.querySelector("[role=status]")!.textContent).toBe("Season activated. rasp is not on sale yet: no capacity planned, it has no active package.");
  });

  it("still confirms the activation when the page cannot reload", async () => {
    let saved = false;
    await openDetail([setup], { season: { status: "UPCOMING" } });
    const load = answer;
    answer = (request) => { if (request.method !== "GET") saved = true; return saved && request.method === "GET" ? { status: 500, body: { message: "Database busy" } } : load(request); };
    await click("Activate season");
    await click("Activate season", dialog());
    expect(text()).toContain("Season activated.");
    expect(text()).toContain("Database busy");
  });
});

describe("starting a season with its products (#821)", () => {
  const boxes = () => [...dialog().querySelectorAll<HTMLInputElement>("input[type=checkbox]")].map((box) => [box.closest("label")!.querySelector("strong")!.textContent, box.checked]);
  const tick = (name: string) => act(async () => [...dialog().querySelectorAll("label")].find((label) => label.textContent!.includes(name))!.querySelector("input")!.click());
  const upcoming = (id: string, missing: SeasonAssignment["sale"]["missing"] = []) => berry(id, { status: "UPCOMING", effectiveStatus: "UPCOMING", sale: { state: "SEASON_NOT_STARTED", missing: ["SEASON_NOT_STARTED", "HARVEST_NOT_STARTED", ...missing] } });
  const mix = [
    berry("on"), upcoming("blue"), upcoming("rasp", ["NO_CAPACITY"]), berry("cloud", { status: "PAUSED", effectiveStatus: "PAUSED", pauseReason: "Frost", version: 7, sale: { state: "HARVEST_PAUSED", missing: ["HARVEST_PAUSED"] } }),
    berry("done", { status: "COMPLETED", sale: { state: "COMPLETED", missing: [] } }), berry("old", { status: "UPCOMING", archivedAt: "2027-01-01", sale: { state: "ARCHIVED", missing: [] } }),
  ];

  it("ticks upcoming products, never paused ones, and sends the chosen ones with their versions", async () => {
    await openDetail(mix, { season: { status: "UPCOMING" } });
    await click("Activate season");
    expect(boxes()).toEqual([["blue", true], ["rasp", true], ["cloud", false]]);
    expect(dialog().textContent).toContain("Paused: Frost");
    expect(dialog().textContent).toContain("rasp: no capacity planned");
    await tick("rasp");
    expect(dialog().textContent).not.toContain("Customers cannot order these yet");
    await tick("cloud");
    await submitDialog();
    expect(writes()).toEqual([{ path: "/api/admin/seasons/s1", method: "PATCH", body: { action: "status", status: "ACTIVE", expectedVersion: 4, harvests: [{ assignmentId: "a-blue", expectedVersion: 2 }, { assignmentId: "a-cloud", expectedVersion: 7 }] } }]);
  });

  it("ticks nothing when resuming, so no product changes unless staff choose it", async () => {
    await openDetail(mix, { season: { status: "PAUSED" } });
    await click("Resume season");
    expect(boxes()).toEqual([["blue", false], ["rasp", false], ["cloud", false]]);
    await submitDialog();
    expect(writes()[0].body).toEqual({ action: "status", status: "ACTIVE", expectedVersion: 4 });
  });

  it("names the product a refusal is about and offers the latest version", async () => {
    await openDetail(mix, { season: { status: "UPCOMING" }, write: () => ({ status: 409, body: { code: "STALE_VERSION", message: "Harvest season changed", detail: { productId: "blue" } } }) });
    await click("Activate season");
    await submitDialog();
    expect(dialog().textContent).toContain("blue: Someone else changed this");
    await click("Load latest version", dialog());
    expect(dialog()).toBeNull();
    expect(sent.filter((request) => request.method === "GET")).toHaveLength(2);
  });
});

describe("harvest progress (#488)", () => {
  const figures = (label: string) => Object.fromEntries([...container.querySelectorAll(`dl[aria-label="${label}"] > div`)].map((row) => [row.querySelector("dt")!.textContent, row.querySelector("dd")!.textContent]));
  const metrics = (orderCount: number, orderedVolumeMl: number, fulfilledVolumeMl: number) => ({ orderCount, orderedVolumeMl, fulfilledVolumeMl });

  it("compares only harvests with a target, and shows more than 100%", async () => {
    await openDetail([
      berry("blue", { targetVolumeMl: 10000, reservedVolumeMl: 1000, orderMetrics: metrics(4, 13000, 12500) }),
      berry("rasp", { targetVolumeMl: null, reservedVolumeMl: 2000, orderMetrics: metrics(1, 3000, 3000) }),
    ]);
    expect(figures("Season totals")).toEqual({ Reserved: "3 L", Orders: "5", Ordered: "16 L", Fulfilled: "15.5 L", Progress: "125% of 10 L" });
    expect(text()).toContain("1 of 2 harvests have a target.");
    expect(figures("blue totals")).toMatchObject({ Reserved: "1 L", Ordered: "13 L", Fulfilled: "12.5 L", Progress: "125% of 10 L" });
    expect(figures("rasp totals")).not.toHaveProperty("Progress");
  });

  it("shows no progress without targets, and only capacity to staff who cannot read orders", async () => {
    await openDetail([berry("rasp", { reservedVolumeMl: 2000, orderMetrics: metrics(1, 3000, 3000) })]);
    expect(figures("Season totals")).not.toHaveProperty("Progress");
    expect(text()).toContain("No harvest has a target yet.");
    await act(async () => root.unmount());
    root = createRoot(container);
    await openDetail([berry("blue", { targetVolumeMl: 10000, reservedVolumeMl: 1000, orderMetrics: null })]);
    expect(figures("Season totals")).toEqual({ Reserved: "1 L" });
    expect(figures("blue totals")).toEqual({ Planned: "0 L", "Last planned day": "None", Reserved: "1 L" });
  });

  it("never rounds up to a target that is not met, and survives a zero target", () => {
    expect([targetProgress(2900, 10000), targetProgress(9999, 10000), targetProgress(10000, 10000), targetProgress(500, 0), targetProgress(500, null)]).toEqual(["29% of 10 L", "99% of 10 L", "100% of 10 L", "Target 0 L", "No target"]);
  });
});

describe("season links and dates", () => {
  it("opens the calendar on today inside the harvest, else on its first day, with the filter the calendar uses", () => {
    const query = (today: string, enforced: boolean) => Object.fromEntries(new URL(availabilityHref(berry("blue"), "s1", { today, enforced }), "http://x").searchParams);
    expect(query("2027-07-31", true)).toEqual({ view: "WEEK", productId: "blue", startDate: "2027-07-31", sharedSeasonId: "s1" });
    expect(query("2027-08-01", false)).toEqual({ view: "WEEK", productId: "blue", startDate: "2027-07-01", seasonId: "a-blue" });
    expect(Object.fromEntries(new URL(ordersHref(berry("blue"), "s1"), "http://x").searchParams)).toEqual({ view: "ALL", sharedSeasonId: "s1", productId: "blue", archive: "ALL" });
  });

  it("moves a leap day to 28 February", () => {
    expect([nextYear("2028-02-29"), nextYear("2027-12-31")]).toEqual(["2029-02-28", "2028-12-31"]);
  });
});
