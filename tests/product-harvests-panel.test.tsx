// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProductHarvests } from "@/app/admin/products/seasons/product-harvests";
import type { ProductHarvest } from "@/app/admin/products/seasons/season-query";
import type { SharedSeason } from "@/app/admin/seasons/season-model";

type Sent = { path: string; method: string; body: Record<string, unknown> | undefined };
let container: HTMLDivElement;
let root: Root;
let sent: Sent[];
let answer: (request: Sent) => { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>;
const onChanged = vi.fn();

const season = (id: string, values: Partial<SharedSeason> = {}): SharedSeason => ({ id, nameFi: id, nameEn: id, startDate: "2027-06-01", endDate: "2027-08-31", status: "ACTIVE", notes: null, version: 1, archivedAt: null, ...values });
const harvest = (id: string, values: Partial<ProductHarvest> = {}): ProductHarvest => ({ id, productId: "blue", nameFi: id, nameEn: id, season: season(`season-${id}`), startDate: "2027-07-01", endDate: "2027-07-31", status: "ACTIVE", effectiveStatus: "ACTIVE", sale: { state: "ON_SALE", missing: [] }, targetVolumeMl: null, notes: null, version: 3, archivedAt: null, usage: { hasUnfinishedOrders: false, hasSales: false, hasOrders: false, orderCount: 0, plannedDays: 0 }, ...values });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  sent = [];
  onChanged.mockReset();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (path, init) => {
    const request = { path: String(path), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined };
    sent.push(request);
    const { status = 200, body } = await answer(request);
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
const labels = () => [...container.querySelectorAll("button")].map((button) => button.textContent);
const dialog = () => container.querySelector<HTMLElement>("[role=alertdialog], [role=dialog]")!;
const writes = () => sent.filter((request) => request.method !== "GET");
async function click(label: string, scope: ParentNode = container) {
  const button = [...scope.querySelectorAll("button")].find((candidate) => candidate.textContent === label);
  expect(button, label).toBeDefined();
  await act(async () => button!.click());
}
async function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const submit = () => act(async () => { dialog().querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const render = (productId = "blue", canManage = true, enforced = true) => act(async () => root.render(createElement(ProductHarvests, { key: productId, productId, canManage, canPlanCapacity: canManage, enforced, today: "2027-07-10", onChanged })));

describe("product harvests panel (#485)", () => {
  it("shows a failed load as a failure, never as a product without harvests, and recovers", async () => {
    answer = () => ({ status: 500, body: { message: "Database busy" } });
    await render();
    expect(text()).toContain("Database busy");
    expect(text()).not.toContain("Not in any season");
    expect(labels()).not.toContain("Add to season");
    answer = () => ({ body: { data: [] } });
    await click("Try again");
    expect(text()).toContain("Not in any season");
    expect(text()).not.toContain("Database busy");
  });

  it("ignores a late answer for the product that was open before", async () => {
    let finishBlue: (value: { body: unknown }) => void = () => {};
    answer = (request) => request.path.includes("/blue/") ? new Promise((resolve) => { finishBlue = resolve; }) : { body: { data: [harvest("rasp-july")] } };
    await render("blue");
    await render("rasp");
    await act(async () => finishBlue({ body: { data: [harvest("blue-july")] } }));
    expect(text()).toContain("season-rasp-july");
    expect(text()).not.toContain("season-blue-july");
  });

  it("links each harvest to its season and pauses only that harvest, with its version", async () => {
    answer = (request) => ({ body: { data: request.method === "GET" ? [harvest("sept", { startDate: "2027-09-01", endDate: "2027-09-30" }), harvest("july")] : {} } });
    await render();
    expect([...container.querySelectorAll("h4 a")].map((link) => link.getAttribute("href"))).toEqual(["/admin/seasons/season-sept", "/admin/seasons/season-july"]);
    await act(async () => [...container.querySelectorAll("button")].filter((button) => button.textContent === "Pause harvest")[1].click());
    expect(dialog().textContent).toContain("Pause the season-july harvest?");
    expect(writes()).toEqual([]);
    await type(dialog().querySelector("textarea")!, "Heavy rain");
    await submit();
    expect(writes()).toEqual([{ path: "/api/admin/products/blue/seasons/july", method: "PATCH", body: { action: "update", status: "PAUSED", reason: "Heavy rain", expectedVersion: 3 } }]);
    expect(dialog()).toBeNull();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("shows why the season and the harvest are paused, and says when no reason is known (#779)", async () => {
    answer = () => ({ body: { data: [harvest("july", { status: "PAUSED", pauseReason: null, season: season("summer", { status: "PAUSED", pauseReason: "Van broken" }) }), harvest("sept", { pauseReason: null })] } });
    await render();
    const [july, sept] = [...container.querySelectorAll("li")].map((item) => item.textContent);
    expect(july).toContain("Season paused: Van broken");
    expect(july).toContain("Harvest paused: no reason was recorded.");
    expect(sept).not.toContain("paused:");
  });

  it("shows the same sale state and steps as the season page, and what is missing after activating (#820)", async () => {
    let status: "UPCOMING" | "ACTIVE" = "UPCOMING";
    answer = (request) => {
      if (request.method === "PATCH") { status = "ACTIVE"; return { body: { data: {} } }; }
      return { body: { data: [harvest("july", { status, sale: status === "UPCOMING" ? { state: "SEASON_PAUSED", missing: ["SEASON_PAUSED", "HARVEST_NOT_STARTED", "NO_CAPACITY"] } : { state: "NO_CAPACITY", missing: ["NO_CAPACITY"] } })] } };
    };
    await render();
    expect(container.querySelector(".status-pill")!.textContent).toBe("Paused with the season");
    expect([...container.querySelectorAll("ol a, ol button")].map((item) => [item.textContent, item.getAttribute("href")])).toEqual([
      ["Open season", "/admin/seasons/season-july"], ["Activate harvest", null], ["Plan capacity", "/admin/availability?view=WEEK&productId=blue&startDate=2027-07-10&sharedSeasonId=season-july"],
    ]);
    await click("Activate harvest");
    expect(container.querySelector("[role=status]")!.textContent).toBe("The season-july harvest is now active. It is not on sale yet: no capacity planned.");
    await render("other", false);
    expect(container.querySelectorAll("ol a, ol button")).toHaveLength(0);
  });

  it("offers only seasons it can join, starts from their dates, and keeps the form open on a conflict", async () => {
    let refused = true;
    answer = (request) => {
      if (request.method === "POST") return refused ? { status: 409, body: { code: "SEASON_WINDOW_CONFLICT", message: "Harvest dates overlap", fieldErrors: { startDate: "Overlaps July" } } } : { body: { data: {} } };
      return { body: { data: request.path === "/api/admin/seasons" ? [season("season-july"), season("old", { archivedAt: "2027-01-01" }), season("autumn", { startDate: "2027-09-01", endDate: "2027-10-31" })] : [harvest("july")] } };
    };
    await render();
    await click("Add to season");
    expect([...dialog().querySelectorAll("select")[0].options].map((option) => option.value)).toEqual(["autumn"]);
    await submit();
    expect(dialog().textContent).toContain("Overlaps July");
    expect(onChanged).not.toHaveBeenCalled();
    refused = false;
    await submit();
    expect(writes().at(-1)).toEqual({ path: "/api/admin/seasons/autumn/products", method: "POST", body: { items: [{ productId: "blue", startDate: "2027-09-01", endDate: "2027-10-31", status: "UPCOMING", targetVolumeMl: null, notes: null }] } });
    expect(dialog()).toBeNull();
    expect(text()).toContain("Added to autumn.");
  });

  it("warns before archiving that the sale dates can move, until seasons control sales (#835)", async () => {
    answer = () => ({ body: { data: [harvest("july")] } });
    for (const [productId, enforced] of [["blue", false], ["other", true]] as const) {
      await render(productId, true, enforced);
      await click("Archive harvest");
      expect(dialog().textContent!.includes("this can change the dates a product sells on")).toBe(!enforced);
      await click("Cancel", dialog());
    }
  });

  it("blocks removing a used harvest, and offers readers no changes", async () => {
    answer = () => ({ body: { data: [harvest("july", { usage: { hasUnfinishedOrders: true, hasSales: true, hasOrders: true, orderCount: 1, plannedDays: 0 } })] } });
    await render();
    await click("Remove harvest");
    expect(dialog().textContent).toContain("It has 1 order, so it cannot be deleted");
    expect([...dialog().querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Cancel"]);
    await click("Cancel", dialog());
    await render("other", false);
    expect(labels()).toEqual(["Show totals"]);
  });
});
