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

describe("orders of a day with cancelled ones (#795)", () => {
  const booked = (id: string, status: string) => ({ id, publicReference: id, customerName: id, mobile: null, productId: "berry", productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "5 L", volumeMl: 5000, priceCents: 4000, status, fulfillmentMethod: "PICKUP" as const });
  const day = (orders: ReturnType<typeof booked>[], active: number) => ({ ordersByDate: { [DATE]: { pickupCount: active, pickupVolumeMl: active * 5000, deliveryCount: 0, deliveryVolumeMl: 0, totalRevenueCents: active * 4000, orders } } });
  const card = () => container.querySelector(".availability-day-card")!.textContent;

  it("counts the same orders on the card and in the inspector, and still lists the cancelled one", async () => {
    await open([harvest], day([booked("MN-1", "CONFIRMED"), booked("MN-2", "CANCELLED_BY_CUSTOMER"), booked("MN-3", "NO_SHOW")], 1));
    expect(card()).toContain("1 order(s)1 pickup · 0 delivery");
    await click("Inspect");
    const inspector = container.querySelector(".availability-inspector")!.textContent;
    expect(inspector).toContain("Orders Booked (1) · 2 cancelled, rejected or no-show");
    expect(inspector).toContain("5 L (1 orders)");
    for (const reference of ["MN-1", "MN-2", "MN-3"]) expect(inspector).toContain(reference);
  });

  it("shows a day with only cancelled orders as having none", async () => {
    await open([harvest], day([booked("MN-2", "CANCELLED")], 0));
    expect(card()).toContain("No orders yet");
    await click("Inspect");
    expect(container.querySelector(".availability-inspector")!.textContent).toContain("Orders Booked (0) · 1 cancelled, rejected or no-show");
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

describe("the day panel of a day customers cannot order from", () => {
  const panel = () => container.querySelector(".availability-inspector")!;
  const summary = () => panel().querySelector("section")!.textContent!;
  const oldRow = (patch: Partial<Row["availability"]> = {}) => row("old", null, null, { capacityMl: 100000, reservedMl: 30000, ...patch });
  const enforced = { sharedSeasonsEnforced: true };
  const openPanel = async (view: string) => {
    if (view === "Week") return click("Inspect");
    await click("Month");
    await act(async () => container.querySelector<HTMLButtonElement>(".availability-month-day")!.click());
  };

  it.each(["Week", "Month"])("agrees with the card when opened from the %s view", async (view) => {
    await open([oldRow()], enforced);
    await openPanel(view);
    expect(summary()).toContain("Sold Out / FrozenTotal30 LReserved30 L (100%)Remaining0 L");
    expect(summary()).toContain("Stored capacity of this row: 100 L");
  });

  it("still changes the stored row", async () => {
    await open([oldRow()], enforced);
    await click("Inspect");
    await click("5 L", panel());
    await click("Freeze date", panel());
    await click("Confirm freeze");
    expect(writes.map((write) => [write.url, write.body.operation])).toEqual([
      ["/api/admin/availability/old", "CAPACITY"],
      ["/api/admin/availability/old", "SOLD_OUT"],
    ]);
    expect(writes[0].body.capacityMl).toBe(95000);
    expect(writes[1].body.manualSoldOut).toBe(true);
  });

  it("offers to reopen a row that is locked itself", async () => {
    await open([oldRow({ manualSoldOut: true, manualSoldOutReason: "Rain" })], enforced);
    await click("Inspect");
    expect(button("Reopen date", panel())).toBeDefined();
    expect(button("Freeze date", panel())).toBeUndefined();
  });

  it.each([
    ["with the switch off", "Week", {}],
    ["on a past day", "Month", { ...enforced, today: "2099-08-20" }],
  ])("keeps the stored figures %s", async (_label, view, options) => {
    await open([oldRow()], options);
    await openPanel(view);
    expect(summary()).toContain("OpenTotal100 LReserved30 L (30%)Remaining70 L");
    expect(summary()).not.toContain("Stored capacity");
  });

  it("keeps the row's own figures when opened from its Table row", async () => {
    await open([oldRow()], enforced);
    await click("Table");
    await act(async () => container.querySelector<HTMLButtonElement>("tbody button")!.click());
    await act(async () => button("Inspect Date & Orders", document)!.click());
    expect(summary()).toContain("OpenTotal100 LReserved30 L (30%)Remaining70 L");
    expect(summary()).not.toContain("Stored capacity");
  });

  it("keeps the figures of a harvest row after the cutover", async () => {
    await open([harvest], enforced);
    await click("Inspect");
    expect(summary()).toContain("OpenTotal70 LReserved0 L (0%)Remaining70 L");
    expect(summary()).not.toContain("Stored capacity");
  });
});

describe("the dialogs of a row customers cannot buy from (#886)", () => {
  const NOTICE = "Customers do not buy from this row, so changing it does not open or close sales on this date.";
  const enforced = { sharedSeasonsEnforced: true };
  const litres = { capacityMl: 100000, reservedMl: 30000 };
  const locked = { ...litres, manualSoldOut: true, manualSoldOutReason: "Rain" };
  const dialog = () => container.querySelector(".admin-dialog")!.textContent!;
  const openFrom = {
    card: async (action: string) => click(action === "Edit capacity" ? action : action.split(" ")[0]),
    panel: async (action: string) => { await click("Inspect"); await click(action, container.querySelector(".availability-inspector")!); },
    "past day's panel": async (action: string) => {
      await click("Month");
      await act(async () => container.querySelector<HTMLButtonElement>(".availability-month-day")!.click());
      await click(action, container.querySelector(".availability-inspector")!);
    },
    table: async (action: string) => {
      await click("Table");
      await act(async () => container.querySelector<HTMLButtonElement>("tbody button")!.click());
      await act(async () => button({ "Freeze date": "Emergency Freeze", "Reopen date": "Reopen Date", "Edit capacity": "Edit Capacity" }[action]!, document)!.click());
    },
  };

  it.each([
    ["card", row("old", null, null, litres), enforced],
    ["panel", row("old", null, null, litres), enforced],
    ["past day's panel", row("old", null, null, litres), { ...enforced, today: "2099-08-20" }],
    ["table", row("old", null, null, litres), enforced],
    ["table", row("old", null, "HARVEST_COVERS", litres), {}],
  ] as const)("say so when opened from the %s", async (from, target, options) => {
    await open([target], options);
    await openFrom[from]("Edit capacity");
    expect(dialog()).toContain(NOTICE);
    expect(dialog()).toContain("Current capacity100 LReserved30 LNew capacity100 L");
    expect(dialog()).not.toContain("New remaining");
    await act(async () => root.unmount());
    root = createRoot(container);
    await open([target], options);
    await openFrom[from]("Freeze date");
    expect(dialog()).toContain("does not open or close sales on this date");
    expect(dialog()).not.toContain("Freezing stops");
  });

  it("still freeze and reopen the stored row, and do not report a change in sales", async () => {
    await open([row("old", null, null, litres)], enforced);
    await click("Freeze");
    await click("Confirm freeze");
    expect(writes[0]).toMatchObject({ url: "/api/admin/availability/old", body: { manualSoldOut: true, soldOutReason: expect.stringContaining("Unsafe weather") } });
    expect(container.textContent).toContain("Sales on this date did not change.");
    await act(async () => root.unmount());
    root = createRoot(container);
    await open([row("old", null, null, locked)], enforced);
    await click("Reopen");
    expect(dialog()).toContain("does not open or close sales on this date");
    expect(dialog()).not.toContain("Reopening allows");
    await click("Reopen date");
    expect(writes[1]).toMatchObject({ url: "/api/admin/availability/old", body: { manualSoldOut: false } });
    expect(container.textContent).toContain("Sales on this date did not change.");
  });

  it.each([
    ["a harvest row", row("harvest", "h1", null, litres), enforced],
    ["an old row while the switch is off", row("old", null, null, litres), {}],
  ])("stay the same for %s", async (_label, target, options) => {
    await open([target], options);
    await click("Edit capacity");
    expect(dialog()).toContain("New remaining70 L");
    expect(dialog()).not.toContain("Customers do not buy");
    await click("Cancel");
    await click("Freeze");
    expect(dialog()).toContain("Freezing stops new customer reservations");
    await click("Confirm freeze");
    expect(container.textContent).toContain("frozen (Unsafe weather");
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
