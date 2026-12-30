// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProductHarvests } from "@/app/admin/products/seasons/product-harvests";
import type { ProductHarvest } from "@/app/admin/products/seasons/season-query";
import type { SharedSeason } from "@/app/admin/seasons/season-model";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { calendar, chosenIn, pressDays, saidIn } from "./admin-calendar-helpers";
import { shownText } from "./shown-text";

type Sent = { path: string; method: string; body: Record<string, unknown> | undefined };
let container: HTMLDivElement;
let root: Root;
let sent: Sent[];
let answer: (request: Sent) => { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>;
const onChanged = vi.fn();
const onVisibility = vi.fn();

const season = (id: string, values: Partial<SharedSeason> = {}): SharedSeason => ({ id, nameFi: id, nameEn: id, startDate: "2027-06-01", endDate: "2027-08-31", status: "ACTIVE", notes: null, version: 1, archivedAt: null, ...values });
const harvest = (id: string, values: Partial<ProductHarvest> = {}): ProductHarvest => ({ id, productId: "blue", nameFi: id, nameEn: id, season: season(`season-${id}`), startDate: "2027-07-01", endDate: "2027-07-31", status: "ACTIVE", effectiveStatus: "ACTIVE", sale: { state: "ON_SALE", missing: [] }, targetVolumeMl: null, notes: null, version: 3, archivedAt: null, usage: { hasUnfinishedOrders: false, hasSales: false, hasOrders: false, orderCount: 0, plannedDays: 0, orderDays: null }, ...values });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  sent = [];
  onChanged.mockReset();
  onVisibility.mockReset();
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
const nameOf = (item: Element) => item.getAttribute("aria-label") ?? shownText(item);
const labels = (scope: ParentNode = container) => [...scope.querySelectorAll("button")].map(nameOf);
const toast = () => shownText(container.querySelector(".ui-toast-region")!);
const dialog = () => container.querySelector<HTMLElement>("[role=alertdialog], [role=dialog]")!;
const writes = () => sent.filter((request) => request.method !== "GET");
async function click(label: string, scope: ParentNode = container) {
  const button = [...scope.querySelectorAll<HTMLElement>("button")].find((candidate) => nameOf(candidate) === label);
  expect(button, label).toBeDefined();
  await act(async () => button!.click());
}
async function pick(name: string, label: string) { await click(`More actions for ${name}`); await click(label, document.querySelector("[role=menu]")!); }
async function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const submit = () => act(async () => { dialog().querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const render = (productId = "blue", canManage = true, enforced = true) => act(async () => root.render(createElement("div", null, createElement(ProductHarvests, { key: productId, productId, berry: "Blueberry", canManage, canPlanCapacity: canManage, enforced, today: "2027-07-10", onChanged, onVisibility }), createElement(AdminToastRegion))));

describe("product harvests panel (#485)", () => {
  it("shows a failed load as a failure, never as a product without harvests, and recovers", async () => {
    answer = () => ({ status: 500, body: { message: "Database busy" } });
    await render();
    expect(text()).toContain("Database busy");
    expect(text()).not.toContain("Not in any season");
    expect(labels()).not.toContain("Add to a season");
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
    expect([...container.querySelectorAll("h3 a")].map((link) => link.getAttribute("href"))).toEqual(["/admin/seasons?open=season-sept", "/admin/seasons?open=season-july"]);
    await pick("season-july", "Pause harvest");
    expect(dialog().textContent).toContain("Pause the harvest in season-july?");
    expect(writes()).toEqual([]);
    await type(dialog().querySelector("input")!, "Heavy rain");
    await submit();
    expect(writes()).toEqual([{ path: "/api/admin/products/blue/seasons/july", method: "PATCH", body: { action: "update", status: "PAUSED", reason: "Heavy rain", expectedVersion: 3 } }]);
    expect(dialog()).toBeNull();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("shows why the season and the harvest are paused, and says when no reason is known (#779)", async () => {
    answer = () => ({ body: { data: [harvest("july", { status: "PAUSED", pauseReason: null, season: season("summer", { status: "PAUSED", pauseReason: "Van broken" }) }), harvest("sept", { pauseReason: null })] } });
    await render();
    const [july, sept] = [...container.querySelectorAll("li")].map((item) => item.textContent);
    expect(july).toContain("The whole season is paused. Reason: Van broken");
    expect(july).toContain("Only this harvest is paused. No reason was recorded.");
    expect(sept).not.toContain("paused");
  });

  it("shows the same sale state and steps as the season page, and what is missing after starting (#820)", async () => {
    let status: "UPCOMING" | "ACTIVE" = "UPCOMING";
    answer = (request) => {
      if (request.method === "PATCH") { status = "ACTIVE"; return { body: { data: {} } }; }
      return { body: { data: [harvest("july", { status, sale: status === "UPCOMING" ? { state: "SEASON_PAUSED", missing: ["SEASON_PAUSED", "HARVEST_NOT_STARTED", "NO_CAPACITY"] } : { state: "NO_CAPACITY", missing: ["NO_CAPACITY"] } })] } };
    };
    await render();
    expect(container.querySelector(".ui-badge")!.textContent).toBe("Paused");
    expect([...container.querySelectorAll("ol a, ol button")].map((item) => [shownText(item), item.getAttribute("href")])).toEqual([
      ["Open season", "/admin/seasons?open=season-july"], ["Start harvest", null], ["Plan litres", "/admin/availability?startDate=2027-07-10&productId=blue&plan=1"],
    ]);
    await click("Start harvest");
    expect(toast()).toBe("Harvest in season-july started. It cannot be ordered yet: the season is paused, no litres are planned.");
    await render("other", false);
    expect(container.querySelectorAll("ol a, ol button")).toHaveLength(0);
  });

  it("leads from a harvest for staff orders only to the product's Visibility (#1067)", async () => {
    answer = () => ({ body: { data: [harvest("july", { sale: { state: "STAFF_ONLY", missing: ["STAFF_ONLY"] } })] } });
    await render();
    expect(container.querySelector(".ui-badge")!.textContent).toBe("Staff orders only");
    await click("Change");
    expect(onVisibility).toHaveBeenCalledTimes(1);
  });

  it("offers only seasons it can join, starts from their dates, and keeps the form open on a conflict", async () => {
    let refused = true;
    answer = (request) => {
      if (request.method === "POST") return refused ? { status: 409, body: { code: "SEASON_WINDOW_CONFLICT", message: "Harvest dates overlap", fieldErrors: { startDate: "Overlaps July" } } } : { body: { data: {} } };
      return { body: { data: request.path === "/api/admin/seasons" ? [season("season-july"), season("old", { archivedAt: "2027-01-01" }), season("autumn", { startDate: "2027-09-01", endDate: "2027-10-31" })] : [harvest("july")] } };
    };
    await render();
    await click("Add to a season");
    expect([...dialog().querySelectorAll("select")[0].options].map((option) => option.value)).toEqual(["autumn"]);
    await submit();
    expect(dialog().textContent).toContain("Overlaps July");
    expect(onChanged).not.toHaveBeenCalled();
    refused = false;
    await submit();
    expect(writes().at(-1)).toEqual({ path: "/api/admin/seasons/autumn/products", method: "POST", body: { items: [{ productId: "blue", startDate: "2027-09-01", endDate: "2027-10-31", status: "UPCOMING", targetVolumeMl: null, notes: null }] } });
    expect(dialog()).toBeNull();
    expect(toast()).toBe("Added to autumn");
  });

  const DAYS = "First and last harvest day";
  it("starts from the longest free part of a season, and joins none without a free day (#1246)", async () => {
    answer = (request) => ({ body: { data: request.path === "/api/admin/seasons"
      ? [season("late", { startDate: "2027-07-20", endDate: "2027-10-31" }), season("only-july", { startDate: "2027-07-05", endDate: "2027-07-25" })] : [harvest("july")] } });
    await render();
    await click("Add to a season");
    expect(chosenIn(calendar(DAYS))).toBe("1 Aug – 31 Oct 2027");
    await pressDays(DAYS, "2027-07-31");
    expect(saidIn(calendar(DAYS))).toBe("31 July is taken. Blueberry is in season-july on 1 Jul – 31 Jul.");
    const select = dialog().querySelector("select")!;
    await act(async () => { select.value = "only-july"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(dialog().textContent).toContain("Blueberry cannot join only-july now. Blueberry is in season-july on 1 Jul – 31 Jul, so no day is free.");
    await submit();
    expect(writes()).toEqual([]);
  });

  it("changes the season's days from either form and goes on with what was typed (#1246)", async () => {
    const july = harvest("july", { usage: { hasUnfinishedOrders: true, hasSales: true, hasOrders: true, orderCount: 2, plannedDays: 0, orderDays: { first: "2027-07-01", last: "2027-07-20" } } });
    const autumn = season("autumn", { startDate: "2027-09-01", endDate: "2027-09-30", version: 5 });
    answer = (request) => ({ body: { data: request.method !== "GET" ? {} : request.path === "/api/admin/seasons" ? [autumn]
      : request.path === "/api/admin/seasons/autumn" ? { season: autumn, assignments: [] } : request.path.startsWith("/api/admin/seasons/") ? { season: july.season, assignments: [] } : [july, harvest("sept", { startDate: "2027-10-10", endDate: "2027-10-20" })] } });
    /** Presses in the form on top. */
    const saveSeason = async () => { await act(async () => { [...container.querySelectorAll("[role=dialog] form")].at(-1)!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); };
    await render();
    await click("Add to a season");
    await type(dialog().querySelector<HTMLInputElement>("input[name=target]")!, "40");
    await click("Later month. The season ends in September.");
    await click("Change the season’s days");
    await pressDays("First and last day of the season", "2027-09-01", "2027-10-31");
    await saveSeason();
    expect(writes()[0]).toMatchObject({ path: "/api/admin/seasons/autumn", method: "PATCH", body: { action: "update", endDate: "2027-10-31", expectedVersion: 5 } });
    expect(dialog().querySelector<HTMLInputElement>("input[name=target]")!.value).toBe("40");
    expect(onChanged).toHaveBeenCalledTimes(1);
    await pressDays(DAYS, "2027-10-10");
    expect(saidIn(calendar(DAYS))).toBe("10 October is taken. Blueberry is in season-sept on 10 Oct – 20 Oct.");
    await pressDays(DAYS, "2027-09-01", "2027-10-09");
    await submit();
    expect(writes()[1]).toMatchObject({ path: "/api/admin/seasons/autumn/products", body: { items: [{ startDate: "2027-09-01", endDate: "2027-10-09", targetVolumeMl: 40_000 }] } });

    // Orders on 1 and 20 July stay in the harvest.
    await pick("season-july", "Edit harvest");
    await pressDays(DAYS, "2027-07-05");
    expect(saidIn(calendar(DAYS))).toBe("5 July has orders before and after it, so it stays in the harvest.");
    await pressDays(DAYS, "2027-06-25", "2027-08-30");
    await submit();
    expect(writes()[2]).toMatchObject({ path: "/api/admin/products/blue/seasons/july", method: "PATCH", body: { action: "update", startDate: "2027-06-25", endDate: "2027-08-30", expectedVersion: 3 } });
  });

  it("warns before archiving that the sale dates can move, until seasons control sales (#835)", async () => {
    answer = () => ({ body: { data: [harvest("july")] } });
    for (const [productId, enforced] of [["blue", false], ["other", true]] as const) {
      await render(productId, true, enforced);
      await pick("season-july", "Archive harvest");
      expect(dialog().textContent!.includes("this can change the dates the berry sells on")).toBe(!enforced);
      await click("Keep it", dialog());
    }
  });

  it("blocks removing a harvest with planned days, leaves removal out once it sold, and offers readers no changes", async () => {
    const used = (values: object) => ({ hasUnfinishedOrders: false, hasSales: false, hasOrders: false, orderCount: 0, plannedDays: 2, orderDays: null, ...values });
    answer = () => ({ body: { data: [harvest("july", { usage: used({}) }), harvest("sold", { usage: used({ hasSales: true, hasOrders: true, orderCount: 1 }) })] } });
    await render();
    await pick("season-july", "Remove harvest");
    expect(dialog().textContent).toContain("It has 2 days with planned or reserved litres, so it cannot be deleted");
    expect(labels(dialog())).toEqual(["Close"]);
    await click("Close", dialog());
    await click("More actions for season-sold");
    expect(labels(document.querySelector("[role=menu]")!)).toEqual(["Edit harvest", "Pause harvest", "Archive harvest"]);
    await render("other", false);
    expect(labels().filter((label) => label !== "Close message")).toEqual(["Show figures", "Show figures"]);
  });
});
