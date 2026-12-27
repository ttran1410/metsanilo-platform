// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AvailabilityWorkspace as Workspace } from "@/domain/availability";

const search = vi.hoisted(() => ({ params: new URLSearchParams("productId=berry") }));
vi.mock("next/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
  return { useRouter: () => router, useSearchParams: () => search.params };
});

import { AvailabilityWorkspace } from "@/app/admin/availability/availability-workspace";
import { invalidateAvailabilityQueries } from "@/app/admin/availability/query/use-availability-query-controller";

// #722: a day can hold an old row next to the harvest's row. Day actions must change the row customers buy from.
type Row = Workspace["rows"][number];
let container: HTMLDivElement;
let root: Root;
let writes: { url: string; body: Record<string, unknown> }[];
let respond: () => Response;
const DATE = "2099-08-10";

function row(id: string, seasonId: string | null, mask: Row["mask"], patch: Partial<Row["availability"]> = {}): Row {
  const availability = { id, shopId: "shop", productId: "berry", businessDate: DATE, seasonId, capacityMl: 70000, reservedMl: 0, acceptsOrders: true, manualSoldOut: false, manualSoldOutReason: null, cutoffOverride: null, version: 4, ...patch };
  return { availability, product: { id: "berry", nameFi: "Mustikka", nameEn: "Blueberry" }, mask, remainingMl: availability.capacityMl - availability.reservedMl, utilization: 0, nearCapacity: false, soldOut: availability.manualSoldOut, packages: [] } as unknown as Row;
}
const old = row("old", null, "HARVEST_COVERS", { capacityMl: 100000, reservedMl: 30000, manualSoldOut: true, manualSoldOutReason: "Season cutover", version: 9 });
const harvest = row("harvest", "h1", null);

function workspace(rows: Row[], options: Partial<Workspace> = {}): Workspace {
  return {
    startDate: DATE, endDate: DATE, today: "2099-08-01", dates: [DATE], rows,
    products: [{ id: "berry", nameFi: "Mustikka", nameEn: "Blueberry", active: true, availableFrom: "2099-08-01", availableThrough: "2099-08-31", showOnHomepage: true, showOnReserve: true, seasons: [{ id: "h1", nameFi: "Pääsato", nameEn: "Main harvest", sharedSeasonId: null, startDate: "2099-08-01", endDate: "2099-08-31" }] }],
    sharedSeasons: [], sharedSeasonsEnforced: false, canReadOrders: true, ordersByDate: {}, queues: { picking: [], pickup: [], delivery: [] }, ...options,
  } as unknown as Workspace;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  invalidateAvailabilityQueries();
  writes = [];
  search.params = new URLSearchParams("productId=berry");
  respond = () => new Response(JSON.stringify({ data: {} }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function open(rows: Row[], options: Partial<Workspace> = {}) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (init?.method !== "PUT") return new Response(JSON.stringify({ data: workspace(rows, options) }));
    writes.push({ url: String(input), body: JSON.parse(String(init.body)) });
    return respond();
  });
  await act(async () => root.render(createElement(AvailabilityWorkspace, { initialWorkspace: workspace(rows, options), canManage: true, canSoldOut: true, canCutoffOverride: true, moduleAccess: {} })));
}
const button = (name: string, scope: ParentNode = container) => [...scope.querySelectorAll("button")].find((item) => (item.getAttribute("aria-label") ?? item.textContent)?.trim() === name);
const click = (name: string, scope?: ParentNode) => act(async () => button(name, scope)!.click());

describe.each([["old row first", [old, harvest]], ["harvest row first", [harvest, old]]])("day actions with the %s", (_, rows) => {
  it("freezes, adjusts, edits and inspects the harvest row", async () => {
    await open(rows);
    // 70 L in the harvest row plus the 30 L the old row's orders hold; the closed old row does not close the day.
    expect(container.querySelector(".availability-day-facts")!.textContent).toBe("Remaining70 LCapacity100 LReserved30 L · 30%");
    expect(container.textContent).not.toContain("Season cutover");

    await click("Freeze");
    await click("Confirm freeze");
    await click("Add 5 litres");
    await click("Edit capacity");
    expect(container.querySelector<HTMLInputElement>("input[type=number]")!.value).toBe("70");
    // happy-dom rejects 70 against step 0.1, so submit without its form validation.
    await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await click("Inspect");
    const inspector = container.querySelector(".availability-inspector")!;
    expect(inspector.textContent).toContain("other rows hold 30 L more");
    await click("Allow today", inspector);

    expect(writes.map((write) => [write.url, write.body.operation, write.body.expectedVersion])).toEqual([
      ["/api/admin/availability/harvest", "SOLD_OUT", 4],
      ["/api/admin/availability/harvest", "CAPACITY", 4],
      ["/api/admin/availability/harvest", "CAPACITY", 4],
      ["/api/admin/availability/harvest", "CUTOFF", 4],
    ]);
    expect(writes[0].body.manualSoldOut).toBe(true);
  });
});

describe("days without a harvest row to act on", () => {
  it("still acts on the old row of a day without a harvest", async () => {
    await open([row("old", null, null)]);
    await click("Freeze");
    await click("Confirm freeze");
    expect(writes[0].url).toBe("/api/admin/availability/old");
  });

  it("explains the missing action instead of using the masked row", async () => {
    await open([old]);
    expect(container.textContent).toContain("The harvest has no capacity on this date yet");
    for (const name of ["Freeze", "Reopen", "Add 5 litres", "Edit capacity"]) expect(button(name)).toBeUndefined();
    await click("Inspect");
    for (const name of ["Freeze date", "Reopen date", "Edit capacity"]) expect(button(name)).toBeUndefined();
  });
});

describe("litres of a day customers cannot order from (#854)", () => {
  const facts = () => container.querySelector(".availability-day-facts")!.textContent;
  const green = () => Boolean(container.querySelector("[class*=emerald-600]"));
  const totals = () => [...container.querySelectorAll("small")].filter((item) => ["Capacity", "Reserved", "Remaining"].includes(item.textContent!)).map((item) => item.nextElementSibling!.textContent);

  it.each([
    ["an old row under a harvest", [row("old", null, "HARVEST_COVERS", { capacityMl: 100000, reservedMl: 30000 })], {}],
    ["two harvests covering the date", [row("old", null, "AMBIGUOUS", { capacityMl: 100000, reservedMl: 30000 }), row("one", "h1", "AMBIGUOUS")], {}],
    ["a harvest that does not cover it", [row("one", "h1", "OUTSIDE_HARVEST", { capacityMl: 100000, reservedMl: 30000 })], {}],
    ["an old row after the cutover", [row("old", null, null, { capacityMl: 100000, reservedMl: 30000 })], { sharedSeasonsEnforced: true }],
  ])("shows only the reserved litres for %s, in Week, Month and the totals", async (_label, rows, options) => {
    await open(rows, options);
    expect(facts()).toBe("Remaining0 LCapacity30 LReserved30 L · 100%");
    expect(totals()).toEqual(["30 L", "30 L · 100%", "0 L"]);
    expect(green()).toBe(false);
    await click("Month");
    expect(container.querySelector(".availability-month-day")!.textContent).toContain("0 L");
    expect(container.querySelector(".availability-month-day")!.className).not.toContain("emerald");
  });

  it("is not green either when nothing is reserved", async () => {
    await open([row("old", null, "HARVEST_COVERS")]);
    expect(facts()).toBe("Remaining0 LCapacity0 LReserved0 L · 0%");
    expect(container.querySelector(".availability-day-card")!.textContent).toContain("Sold Out");
    expect(green()).toBe(false);
  });

  it("keeps the figures of an old row while the switch is off, and of past days", async () => {
    await open([row("old", null, null, { capacityMl: 100000, reservedMl: 30000 })]);
    expect(facts()).toBe("Remaining70 LCapacity100 LReserved30 L · 30%");
    await act(async () => root.unmount());
    root = createRoot(container);
    await open([row("old", null, "HARVEST_COVERS", { capacityMl: 100000, reservedMl: 30000 })], { today: "2099-08-20" });
    expect(facts()).toBe("Remaining70 LCapacity100 LReserved30 L · 30%");
  });

  it("does not change another product's litres when all products show", async () => {
    search.params = new URLSearchParams();
    const other = row("rasp", null, null, { productId: "rasp", capacityMl: 50000, reservedMl: 10000 });
    await open([row("old", null, "HARVEST_COVERS", { capacityMl: 100000, reservedMl: 30000 }), { ...other, product: { ...other.product, id: "rasp", nameEn: "Raspberry" } }]);
    expect(facts()).toBe("Remaining40 LCapacity80 LReserved40 L · 50%");
    expect(container.querySelector(".availability-day-card")!.textContent).toContain("Mixed availability");
  });
});

it("closes the dialog and reloads the day when the row changed meanwhile", async () => {
  await open([harvest, old]);
  respond = () => new Response(JSON.stringify({ code: "STALE_VERSION", message: "Availability changed" }), { status: 409 });
  await click("Freeze");
  await click("Confirm freeze");
  expect(container.querySelector("[role=dialog]")).toBeNull();
  expect(container.textContent).toContain("Availability changed");
  expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method !== "PUT")).toHaveLength(1);
});
