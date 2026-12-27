// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupBlockedDates, remainingHarvest } from "@/app/admin/availability/planning/batch-plan-dates";
import { BatchPlannerPanel } from "@/app/admin/availability/planning/batch-planner-panel";

// #822: a plan opened for one product in a season starts from its harvest, and a preview says which days are blocked.
const HARVESTS: Record<string, { startDate: string; endDate: string }> = {
  rasp: { startDate: "2026-12-25", endDate: "2027-02-10" }, blue: { startDate: "2027-01-05", endDate: "2027-01-20" }, old: { startDate: "2026-07-01", endDate: "2026-07-31" },
};
const products = [{ id: "rasp", nameFi: "Vadelma", nameEn: "Raspberry" }, { id: "blue", nameFi: "Mustikka", nameEn: "Blueberry" }, { id: "old", nameFi: "Lakka", nameEn: "Cloudberry" }, { id: "none", nameFi: "Puolukka", nameEn: "Lingonberry" }];
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const open = (initialProductId?: string, seasonChosen = true) => act(async () => root.render(createElement(BatchPlannerPanel, {
  initialStartDate: "2026-12-27", initialEndDate: "2026-12-28", today: "2026-12-27", products, initialProductId, harvestOf: (id) => seasonChosen ? HARVESTS[id] : undefined, onClose: vi.fn(), onApplied: vi.fn(), onRefreshAvailability: vi.fn(),
})));
const inputs = () => [...container.querySelectorAll<HTMLInputElement>("input[type=date]")];
const dates = () => inputs().map((input) => input.value);
const button = (label: string) => [...container.querySelectorAll("button")].find((candidate) => candidate.textContent === label);
const setEnd = (value: string) => act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(inputs()[1]), "value")!.set!.call(inputs()[1], value); inputs()[1].dispatchEvent(new Event("input", { bubbles: true })); });
const choose = (id: string) => act(async () => { const select = container.querySelector("select")!; select.value = id; select.dispatchEvent(new Event("change", { bubbles: true })); });
const submit = () => act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

type Block = "OUTSIDE_WINDOW" | "COMPLETED";
function answerPreview(blockOf: (date: string) => Block | null, reserved: string[] = []) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (_path, init) => {
    const { productId, dates: planned } = JSON.parse(String(init!.body)) as { productId: string; dates: string[] };
    const entries = planned.map((date) => ({ date, operation: "CREATE", availabilityId: null, currentCapacityMl: null, reservedMl: 0, nextCapacityMl: 50000, version: null, block: blockOf(date), canApply: !blockOf(date) && !reserved.includes(date) }));
    const blocked = entries.filter((entry) => !entry.canApply).length;
    return Response.json({ data: { productId, productName: "Vadelma", productNameEn: "Raspberry", assignments: [], entries, summary: { creates: entries.length - blocked, overwrites: 0, blocked } } });
  });
}

describe("starting dates", () => {
  it("suggests the rest of the chosen product's harvest, and shows its dates before any preview", async () => {
    await open("rasp");
    expect(dates()).toEqual(["2026-12-27", "2027-02-10"]);
    expect(container.textContent).toContain("Harvest: 25 Dec 2026 – 10 Feb 2027");
    await setEnd("2027-01-02");
    await act(async () => button("Whole harvest")!.click());
    expect(dates()).toEqual(["2026-12-27", "2027-02-10"]);
  });

  it("keeps the dates on screen for several products, without a season, and for a harvest that has ended", async () => {
    for (const [product, seasonChosen] of [[undefined, true], ["rasp", false], ["old", true], ["none", true]] as const) {
      await act(async () => root.unmount());
      root = createRoot(container);
      await open(product, seasonChosen);
      expect(dates(), String(product)).toEqual(["2026-12-27", "2026-12-28"]);
      expect(button("Whole harvest")).toBeUndefined();
      expect(container.textContent!.includes("It has ended"), String(product)).toBe(product === "old");
    }
  });

  it("follows another product's harvest until staff change the dates", async () => {
    await open("rasp");
    await choose("blue");
    expect(dates()).toEqual(["2027-01-05", "2027-01-20"]);
    await setEnd("2027-01-10");
    await choose("rasp");
    expect(dates()).toEqual(["2027-01-05", "2027-01-10"]);
  });

  it("counts today and the last day as part of the harvest", () => {
    expect(remainingHarvest(HARVESTS.blue, "2027-01-20")).toEqual({ startDate: "2027-01-20", endDate: "2027-01-20" });
    expect(remainingHarvest(HARVESTS.blue, "2027-01-21")).toBeNull();
  });
});

describe("blocked dates in a preview", () => {
  it("lists them as ranges, apart from the new dates, and can cut the plan to the harvest", async () => {
    const fetch = answerPreview((date) => date > "2027-02-10" ? "OUTSIDE_WINDOW" : null);
    await open("rasp");
    await setEnd("2027-02-15");
    await submit();
    const review = container.querySelector("section[aria-label='Batch plan preview']")!;
    expect(review.querySelector("h4")!.textContent).toBe("46 new · 0 overwritten · 5 blocked");
    expect([...review.querySelectorAll("section[aria-label='Blocked dates'] li")].map((item) => item.textContent)).toEqual(["Raspberry (Vadelma), 11 Feb 2027 – 15 Feb 2027: outside harvest window"]);
    expect(review.querySelectorAll("article")).toHaveLength(46);
    expect(container.querySelector<HTMLButtonElement>("button[type=submit]")!.disabled).toBe(true);

    await act(async () => button("Plan only the harvest dates")!.click());
    expect(dates()).toEqual(["2026-12-27", "2027-02-10"]);
    // Nothing is saved: the shorter plan needs its own preview.
    expect(button("Preview plan")).toBeDefined();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("offers no shorter plan when something else blocks a date, and lists days below reserved litres first", async () => {
    answerPreview((date) => date > "2027-02-10" ? "OUTSIDE_WINDOW" : null, ["2027-01-03"]);
    await open("rasp");
    await setEnd("2027-02-15");
    await submit();
    expect(button("Plan only the harvest dates")).toBeUndefined();
    expect(container.querySelector("article")!.textContent).toContain("3 Jan 2027 · Below the litres already reserved");
  });

  it("starts a new range at another reason or a free day, not at a day the preset skips", () => {
    const entry = (date: string, block: Block | null) => ({ date, block });
    expect(groupBlockedDates([entry("2027-01-01", "COMPLETED"), entry("2027-01-04", "COMPLETED"), entry("2027-01-05", "OUTSIDE_WINDOW"), entry("2027-01-06", null), entry("2027-01-07", "OUTSIDE_WINDOW")])).toEqual([
      { startDate: "2027-01-01", endDate: "2027-01-04", block: "COMPLETED" }, { startDate: "2027-01-05", endDate: "2027-01-05", block: "OUTSIDE_WINDOW" }, { startDate: "2027-01-07", endDate: "2027-01-07", block: "OUTSIDE_WINDOW" },
    ]);
  });
});
