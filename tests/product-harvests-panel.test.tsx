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
const harvest = (id: string, values: Partial<ProductHarvest> = {}): ProductHarvest => ({ id, productId: "blue", nameFi: id, nameEn: id, season: season(`season-${id}`), startDate: "2027-07-01", endDate: "2027-07-31", status: "ACTIVE", effectiveStatus: "ACTIVE", sale: { state: "ON_SALE", missing: [] }, salePeriods: [], closedDays: [], targetVolumeMl: null, notes: null, version: 3, archivedAt: null, usage: { hasUnfinishedOrders: false, hasSales: false, hasOrders: false, orderCount: 0, plannedDays: 0, orderDays: null }, ...values });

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
const render = (productId = "blue", canManage = true, enforced = true, canPlanCapacity = canManage) => act(async () => root.render(createElement("div", null, createElement(ProductHarvests, { key: productId, productId, berry: "Blueberry", canManage, canPlanCapacity, enforced, today: "2027-07-10", onChanged, onVisibility }), createElement(AdminToastRegion))));

describe("product harvests panel (#485)", () => {
  it("shows a failed load as a failure, never as a product without harvests, and recovers", async () => {
    answer = () => ({ status: 500, body: { message: "Database busy" } });
    await render();
    expect(text()).toContain("Database busy");
    expect(text()).not.toContain("Not in any season");
    expect(labels()).not.toContain("Plan harvest");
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
    await click("Plan harvest");
    expect(dialog().textContent).toContain("Plan a blueberry harvest");
    // One season can take it, so it is named, not chosen.
    expect(dialog().textContent).toContain("In autumn, 1 Sept – 31 Oct 2027");
    await submit();
    expect(dialog().textContent).toContain("Overlaps July");
    expect(onChanged).not.toHaveBeenCalled();
    refused = false;
    await submit();
    expect(writes().at(-1)).toEqual({ path: "/api/admin/seasons/autumn/products", method: "POST", body: { items: [{ productId: "blue", startDate: "2027-09-01", endDate: "2027-10-31", status: "UPCOMING", targetVolumeMl: null, notes: null }] } });
    expect(dialog()).toBeNull();
    expect(toast()).toBe("Blueberry is planned in autumn");
  });

  const DAYS = "First and last harvest day";
  it("starts from the longest free part of a season, and joins none without a free day (#1246)", async () => {
    answer = (request) => ({ body: { data: request.path === "/api/admin/seasons"
      ? [season("late", { startDate: "2027-07-20", endDate: "2027-10-31" }), season("only-july", { startDate: "2027-07-05", endDate: "2027-07-25" })] : [harvest("july")] } });
    await render();
    await click("Plan harvest");
    expect(chosenIn(calendar(DAYS))).toBe("1 Aug – 31 Oct 2027");
    await pressDays(DAYS, "2027-07-31");
    expect(saidIn(calendar(DAYS))).toBe("31 July is taken. Blueberry is in season-july on 1 Jul – 31 Jul.");
    const select = dialog().querySelector("select")!;
    expect([...select.options].map(({ value }) => value)).toEqual(["only-july", "late"]);
    await act(async () => { select.value = "only-july"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(dialog().textContent).toContain("Blueberry cannot join only-july now. Blueberry is in season-july on 1 Jul – 31 Jul, so no day is free.");
    await submit();
    expect(writes()).toEqual([]);
  });

  it("changes the season's days from either form and goes on with what was typed (#1246)", async () => {
    const july = harvest("july", { usage: { hasUnfinishedOrders: true, hasSales: true, hasOrders: true, orderCount: 2, plannedDays: 0, orderDays: { first: "2027-07-01", last: "2027-07-20" } } });
    const autumn = season("autumn", { startDate: "2027-09-01", endDate: "2027-09-30", version: 5 });
    answer = (request) => ({ body: { data: request.method !== "GET" ? {} : request.path === "/api/admin/seasons" ? [autumn] : request.path.endsWith("/product-options") ? []
      : request.path === "/api/admin/seasons/autumn" ? { season: autumn, assignments: [] } : request.path.startsWith("/api/admin/seasons/") ? { season: july.season, assignments: [] } : [july, harvest("sept", { startDate: "2027-10-10", endDate: "2027-10-20" })] } });
    /** Presses in the form on top. */
    const saveSeason = async () => { await act(async () => { [...container.querySelectorAll("[role=dialog] form")].at(-1)!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); };
    await render();
    await click("Plan harvest");
    await click("Add a target or a note");
    expect(document.activeElement).toBe(dialog().querySelector("input[name=target]"));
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
    await pick("season-july", "Edit days");
    await pressDays(DAYS, "2027-07-05");
    expect(saidIn(calendar(DAYS))).toBe("5 July has orders before and after it, so it stays in the harvest.");
    await pressDays(DAYS, "2027-06-25", "2027-08-30");
    await submit();
    expect(writes()[2]).toMatchObject({ path: "/api/admin/products/blue/seasons/july", method: "PATCH", body: { action: "update", startDate: "2027-06-25", endDate: "2027-08-30", expectedVersion: 3 } });
  });

  /** What the seasons, the berry's harvests, and the days without a harvest answer. */
  const plan = async (seasons: SharedSeason[], harvests: ProductHarvest[] = [], held: object[] = [], { enforced = true, canPlanCapacity = true } = {}) => {
    answer = (request) => ({ body: { data: request.method !== "GET" ? {} : request.path === "/api/admin/seasons" ? seasons : request.path.endsWith("/product-options") ? [{ id: "blue", legacyReservations: held }] : harvests } });
    await render("blue", true, enforced, canPlanCapacity);
    await click("Plan harvest");
  };
  const input = (name: string) => dialog().querySelector<HTMLInputElement>(`[name=${name}]`)!;
  const choose = async (select: HTMLElement, value: string) => act(async () => { (select as HTMLSelectElement).value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
  const startNow = () => [...dialog().querySelectorAll("label")].find((label) => shownText(label) === "Start it at once")?.querySelector("input");

  it("plans the days and the litres in one save, without days that passed (#1247)", async () => {
    await plan([season("summer", { startDate: "2027-07-01", endDate: "2027-07-18" })], [], [{ date: "2027-07-12", reservedMl: 5000, remainingMl: 5000 }]);
    expect(dialog().textContent).toContain("You can add litres later. It is not on sale until then.");
    expect(startNow()!.checked).toBe(false);
    await type(input("litres"), "lots");
    await submit();
    expect(dialog().textContent).toContain("Write the litres, such as 25.");
    expect(document.activeElement).toBe(input("litres"));
    await type(input("litres"), "25");
    // Today is Saturday 10 July.
    expect(shownText(dialog())).toContain("9 days, 225 L in all. 9 days have passed and get no litres.");
    await choose(input("on"), "MON_FRI");
    expect(shownText(dialog())).toContain("5 days, 125 L in all. 7 days have passed and get no litres.");
    expect(shownText(dialog())).toContain("1 day of blueberry may sell the same berries twice.");
    expect(startNow()!.checked).toBe(true);
    await submit();
    expect(writes()).toEqual([{ path: "/api/admin/seasons/summer/products", method: "POST", body: { items: [{ productId: "blue", startDate: "2027-07-01", endDate: "2027-07-18", status: "ACTIVE", targetVolumeMl: null, notes: null, litres: { capacityMl: 25_000, dates: ["2027-07-12", "2027-07-13", "2027-07-14", "2027-07-15", "2027-07-16"] } }] } }]);
    expect(toast()).toBe("Blueberry is planned in summer");
  });

  it("explains litres that reach no day, and lets staff keep a harvest from starting (#1247)", async () => {
    await plan([season("summer", { startDate: "2027-07-01", endDate: "2027-07-18" })]);
    await type(input("litres"), "25");
    await pressDays(DAYS, "2027-07-12", "2027-07-13");
    await choose(input("on"), "SAT_SUN");
    await submit();
    expect(dialog().textContent).toContain("None of these days is in the harvest.");
    await pressDays(DAYS, "2027-07-01", "2027-07-05");
    expect(dialog().textContent).toContain("These days have passed, so they get no litres.");
    expect(writes()).toEqual([]);
    await pressDays(DAYS, "2027-07-12", "2027-07-18");
    await act(async () => startNow()!.click());
    await submit();
    expect(writes()[0].body).toMatchObject({ items: [{ status: "UPCOMING", litres: { dates: ["2027-07-17", "2027-07-18"] } }] });
  });

  it("offers the running season first, and never a completed or archived one (#1247)", async () => {
    await plan([season("later", { status: "UPCOMING", startDate: "2028-06-01", endDate: "2028-08-31" }), season("ended", { startDate: "2027-05-01", endDate: "2027-06-30" }), season("done", { status: "COMPLETED" }), season("old", { archivedAt: "2027-01-01" }), season("now"), season("next", { status: "UPCOMING", startDate: "2027-09-01", endDate: "2027-09-30" })]);
    expect([...dialog().querySelector("select")!.options].map(({ value }) => value)).toEqual(["now", "next", "later", "ended"]);
  });

  it("leads to the harvest's days when every open season has the berry (#1247)", async () => {
    const july = harvest("july");
    await plan([july.season as SharedSeason, season("done", { status: "COMPLETED" })], [july]);
    expect(dialog().textContent).toContain("Blueberry is already in season-july. A season has one harvest of each berry. To sell it on more days, change its days.");
    await click("Edit its days", dialog());
    expect(chosenIn(calendar(DAYS))).toBe("1 Jul – 31 Jul 2027");
  });

  it("does not offer the days of an archived harvest (#1247)", async () => {
    const july = harvest("july", { archivedAt: "2027-07-09" });
    await plan([july.season as SharedSeason], [july]);
    expect(dialog().textContent).toContain("That harvest is archived, so its days can no longer change.");
    expect(labels(dialog())).not.toContain("Edit its days");
  });

  it("leads to a season when none is open: a copy of the latest or an empty one (#1247)", async () => {
    const links = () => [...dialog().querySelectorAll("a")].map((link) => [shownText(link), link.getAttribute("href")]);
    await plan([season("y25", { status: "COMPLETED", startDate: "2025-06-01", endDate: "2025-08-31" }), season("y26", { status: "COMPLETED", startDate: "2026-06-01", endDate: "2026-08-31" })]);
    expect(dialog().textContent).toContain("A harvest belongs to a season, and there is no season to plan for yet.");
    // The guided setup ticks it (#830).
    expect(dialog().textContent).toContain("and blueberry is added for you");
    expect(links()).toEqual([["Start an empty season", "/admin/seasons?form=new&berry=blue"], ["Copy y26", "/admin/seasons?open=y26&form=copy&berry=blue"]]);
    await click("Cancel", dialog());
    await plan([]);
    expect(links()).toEqual([["Start an empty season", "/admin/seasons?form=new&berry=blue"]]);
  });

  it.each([[null, true, "come along, blueberry too."], ["2027-07-09", true, "come along, and blueberry is added for you."], ["2027-07-09", false, "come along. Then add blueberry there."]])("says whether this berry comes along with the copy, which an archived harvest does not (#1247): %s, seasons in control %s", async (archivedAt, enforced, said) => {
    const last = season("y26", { status: "COMPLETED" });
    await plan([last], [harvest("july", { season: last, archivedAt })], [], { enforced });
    expect(dialog().textContent).toContain(said);
  });

  it.each([["before seasons control sales", { enforced: false }], ["of staff who may not plan them", { canPlanCapacity: false }]])("asks for no litres %s (#1247)", async (_, access) => {
    await plan([season("summer")], [], [], access);
    expect(input("litres")).toBeNull();
    expect(sent.some(({ path }) => path.endsWith("/product-options"))).toBe(false);
    await submit();
    expect(writes()[0].body).toEqual({ items: [{ productId: "blue", startDate: "2027-06-01", endDate: "2027-08-31", status: "UPCOMING", targetVolumeMl: null, notes: null }] });
  });

  it("sells a harvest that sold and ran out again, through its season, in the same words as the season page (#1248)", async () => {
    // Today is 10 July: sold 1–5 July and finished.
    const sold = harvest("july", { endDate: "2027-07-05", sale: { state: "ENDED", missing: [] }, usage: { hasUnfinishedOrders: false, hasSales: true, hasOrders: true, orderCount: 2, plannedDays: 0, orderDays: null }, salePeriods: [{ startDate: "2027-07-01", endDate: "2027-07-05" }] });
    answer = (request) => ({ body: { data: request.method === "GET" ? [sold] : {} } });
    for (const access of [[true, true, false], [false, true], [true, false]] as const) {
      await render("blue", ...access);
      expect(labels()).not.toContain("Sell again");
    }
    await render();
    await click("Sell again");
    expect(dialog().querySelector("h2")!.textContent).toBe("Sell blueberry again");
    await pressDays("New days to sell on", "2027-07-20", "2027-07-22");
    await type(dialog().querySelector<HTMLInputElement>("input[name=litres]")!, "10");
    expect(shownText(dialog())).toContain("It stays one harvest, now 1 Jul – 22 Jul. 6 Jul – 19 Jul stay closed, because there are no litres.");
    await submit();
    expect(writes()).toEqual([{ path: "/api/admin/seasons/season-july/products/blue", method: "PATCH", body: { action: "sell_again", assignmentId: "july", expectedVersion: 3, capacityMl: 10_000, dates: ["2027-07-20", "2027-07-21", "2027-07-22"] } }]);
    expect(toast()).toBe("Blueberry is on sale again, 20 Jul – 22 Jul");
    expect(onChanged).toHaveBeenCalledTimes(1);

    answer = () => ({ body: { data: [{ ...sold, endDate: "2027-07-22", sale: { state: "ON_SALE", missing: [] }, salePeriods: [{ startDate: "2027-07-01", endDate: "2027-07-05" }, { startDate: "2027-07-20", endDate: "2027-07-22" }] }] } });
    await render("again");
    expect(shownText(container.querySelector("li header")!)).toContain("Harvest 1 Jul – 22 Jul 2027 · No targetOn sale 1–5 Jul and 20–22 Jul");
    expect(labels()).not.toContain("Sell again");
  });

  it("goes on with the latest version of a harvest and what was typed (#1287)", async () => {
    let stored = harvest("july");
    answer = (request) => request.method === "GET" ? { body: { data: [stored] } } : { status: 409, body: { code: "STALE_VERSION", message: "Changed" } };
    await render();
    await pick("season-july", "Edit days");
    await type(dialog().querySelector<HTMLInputElement>("input[name=target]")!, "12");
    await submit();
    stored = harvest("july", { endDate: "2027-07-25", version: 9 });
    await click("Load the latest version");
    expect(chosenIn(calendar("First and last harvest day"))).toBe("1 Jul – 25 Jul 2027");
    await submit();
    expect(writes()[1].body).toMatchObject({ endDate: "2027-07-25", targetVolumeMl: 12_000, expectedVersion: 9 });
    stored = harvest("july", { archivedAt: "2027-07-10" });
    await click("Load the latest version");
    expect(dialog()).toBeNull();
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
    expect(labels(document.querySelector("[role=menu]")!)).toEqual(["Edit days", "Pause harvest", "Archive harvest"]);
    await render("other", false);
    expect(labels().filter((label) => label !== "Close message")).toEqual(["Show figures", "Show figures"]);
  });
});
