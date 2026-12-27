// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AvailabilityWorkspace as Workspace } from "@/domain/availability";

const url = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
  return { useRouter: () => router, useSearchParams: () => url.params };
});

import { AvailabilityWorkspace } from "@/app/admin/availability/availability-workspace";
import { invalidateAvailabilityQueries } from "@/app/admin/availability/query/use-availability-query-controller";

// #829: Availability writes products, seasons, dates and litres as Seasons does, and links back to the season.
const DATE = "2026-12-31";
const harvest = { id: "h1", nameFi: "Vadelman sato", nameEn: "Raspberry harvest", startDate: "2026-12-25", endDate: "2027-02-10", archivedAt: null, sharedSeasonId: "winter" };
const products = [
  { id: "rasp", nameFi: "Vadelma", nameEn: "Raspberry", active: true, availableFrom: "2026-12-01", availableThrough: "2027-03-01", seasons: [harvest, { ...harvest, id: "h2", nameFi: "Oma sato", nameEn: "Own harvest", sharedSeasonId: null }] },
  { id: "goji", nameFi: "Goji", nameEn: "Goji", active: true, availableFrom: "2026-12-01", availableThrough: "2027-03-01", seasons: [] },
];
const row = { availability: { id: "row", shopId: "shop", productId: "rasp", businessDate: DATE, seasonId: "h1", capacityMl: 1_042_500, reservedMl: 2500, acceptsOrders: true, manualSoldOut: false, manualSoldOutReason: null, cutoffOverride: null, version: 1 }, product: products[0], mask: null, remainingMl: 1_040_000, utilization: 0, nearCapacity: false, soldOut: false, packages: [] };

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  invalidateAvailabilityQueries();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function open(query: string, { enforced = true, moduleAccess = {} }: { enforced?: boolean; moduleAccess?: Record<string, boolean> } = {}) {
  url.params = new URLSearchParams(query);
  const workspace = {
    startDate: "2026-12-28", endDate: "2027-01-03", today: "2026-12-27", dates: [DATE], rows: [row], products,
    sharedSeasons: [{ id: "winter", nameFi: "Talvi 2027", nameEn: "Winter 2027", startDate: "2026-12-01", endDate: "2027-03-31", status: "ACTIVE", archivedAt: null }],
    sharedSeasonsEnforced: enforced, canReadOrders: true, ordersByDate: {}, queues: { picking: [], pickup: [], delivery: [] },
  } as unknown as Workspace;
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ data: workspace }));
  await act(async () => root.render(createElement(AvailabilityWorkspace, { initialWorkspace: workspace, canManage: true, canSoldOut: true, canCutoffOverride: true, moduleAccess })));
}
const options = (label: string) => {
  const field = [...container.querySelectorAll("label")].find((item) => item.querySelector("span")?.textContent?.trim() === label)!;
  return [...field.querySelectorAll("option")].map((option) => option.textContent);
};
const click = (name: string) => act(async () => [...container.querySelectorAll("button")].find((item) => (item.getAttribute("aria-label") ?? item.textContent)?.trim() === name)!.click());
const seasonLink = () => [...container.querySelectorAll("a")].find((link) => link.textContent === "Open season")?.getAttribute("href");

describe("names, dates and litres", () => {
  it("writes them as Seasons does in the filters, header and week", async () => {
    await open("productId=rasp&sharedSeasonId=winter");
    expect(options("Product")).toEqual(["All products", "Raspberry (Vadelma)", "Goji"]);
    expect(options("Season")).toEqual(["All seasons", "Winter 2027 (Talvi 2027) · 1 Dec 2026 – 31 Mar 2027"]);
    expect(container.querySelector(".availability-window-navigation strong")!.textContent).toBe("28 Dec 2026 – 3 Jan 2027");
    expect(container.querySelector(".availability-day-card h3")!.textContent).toBe("31 Dec");
    expect(container.querySelector(".availability-day-facts")!.textContent).toBe("Remaining1,040 LCapacity1,042.5 LReserved2.5 L · 0%");
    expect(container.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it("writes them the same in messages and dialogs", async () => {
    await open("productId=rasp");
    await click("Add 5 litres");
    expect(container.textContent).toContain("Added 5 L for Raspberry (Vadelma) on 31 Dec 2026.");
    await click("Edit capacity");
    expect(container.querySelector("#availability-edit-title")!.textContent).toBe("Raspberry (Vadelma) · 31 Dec 2026");
    await click("Cancel");
    await click("Freeze");
    expect(container.querySelector("[role=dialog]")!.textContent).toContain("Freeze 31 Dec 2026?Raspberry (Vadelma)");
  });

  it("names a table row's harvest by its season", async () => {
    await open("view=TABLE");
    const cells = [...container.querySelectorAll("tbody td")].map((cell) => cell.textContent);
    expect(cells.slice(0, 2)).toEqual(["31 Dec 2026 (Thu)", "Raspberry (Vadelma)Winter 2027 (Talvi 2027)"]);
  });
});

describe("link back to the season", () => {
  it("opens the chosen season", async () => {
    await open("productId=rasp&sharedSeasonId=winter");
    expect(seasonLink()).toBe("/admin/seasons/winter");
  });

  it("opens the season of the chosen harvest while the switch is off", async () => {
    await open("productId=rasp&seasonId=h1", { enforced: false });
    expect(options("Season")).toEqual(["All seasons", "Winter 2027 (Talvi 2027) · 25 Dec 2026 – 10 Feb 2027", "Own harvest (Oma sato) · 25 Dec 2026 – 10 Feb 2027"]);
    expect(seasonLink()).toBe("/admin/seasons/winter");
  });

  it.each([
    ["all seasons", "productId=rasp", {}],
    ["an unknown season", "productId=rasp&sharedSeasonId=gone", {}],
    ["staff who may not open Seasons", "productId=rasp&sharedSeasonId=winter", { moduleAccess: { seasons: false } }],
    ["a harvest without a season", "productId=rasp&seasonId=h2", { enforced: false }],
  ])("is not shown for %s", async (_, query, setup) => {
    await open(query, setup);
    expect(seasonLink()).toBeUndefined();
  });
});
