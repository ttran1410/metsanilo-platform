// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BatchPlannerPanel } from "@/app/admin/availability/planning/batch-planner-panel";

// #703: planning a harvest must show litres already reserved on the same day outside it.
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

async function previewPlan(legacyReservation: { capacityMl: number; reservedMl: number; remainingMl: number } | null) {
  const entry = { date: "2099-07-05", operation: "CREATE", availabilityId: null, currentCapacityMl: null, reservedMl: 0, legacyReservation, nextCapacityMl: 50000, version: null, block: null, canApply: true };
  // Two products on one date: the warning counts dates, not product rows.
  const products = [{ id: "straw", nameFi: "Mansikka", nameEn: "Strawberry" }, { id: "blue", nameFi: "Mustikka", nameEn: "Blueberry" }];
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ data: { productId: "straw", productName: "Mansikka", productNameEn: "Strawberry", assignments: [], entries: [entry], summary: { creates: 1, overwrites: 0, blocked: 0 } } }));
  await act(async () => root.render(createElement(BatchPlannerPanel, { initialStartDate: "2099-07-05", initialEndDate: "2099-07-05", products, today: "2099-07-01", harvestOf: () => undefined, onClose: vi.fn(), onApplied: vi.fn(), onRefreshAvailability: vi.fn() })));
  await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  return { warning: container.querySelector("[role=status]")?.textContent, text: container.textContent!, apply: container.querySelector<HTMLButtonElement>("button[type=submit]")! };
}

it("warns when the plan offers more than still fits, without blocking it", async () => {
  const { warning, text, apply } = await previewPlan({ capacityMl: 60000, reservedMl: 12000, remainingMl: 48000 });
  expect(warning).toContain("1 date already has orders outside this harvest");
  expect(text).toContain("12 L of 60 L already reserved outside this harvest · plan at most 48 L");
  expect(apply.textContent).toContain("Apply reviewed plan");
  expect(apply.disabled).toBe(false);
});

it("shows the reserved litres without a warning when the plan exactly fits, and nothing when none are reserved", async () => {
  const fits = await previewPlan({ capacityMl: 60000, reservedMl: 10000, remainingMl: 50000 });
  expect(fits.warning).toBeUndefined();
  expect(fits.text).toContain("10 L of 60 L already reserved outside this harvest");
  await act(async () => root.unmount());
  root = createRoot(container);
  const none = await previewPlan(null);
  expect(none.warning).toBeUndefined();
  expect(none.text).not.toContain("outside this harvest");
});
