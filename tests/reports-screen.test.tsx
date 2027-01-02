// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Like Next, useSearchParams follows pushState and Back/Forward.
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (notify: () => void) => {
    window.addEventListener("popstate", notify);
    return () => window.removeEventListener("popstate", notify);
  };
  return { useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)) };
});

import { ReportsWorkspace } from "@/app/admin/reports/reports-workspace";
import { invalidateAdminQuery } from "@/app/admin/shared/query-cache";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";

import type { ReportData } from "@/app/admin/reports/report-model";

type Access = Parameters<typeof ReportsWorkspace>[0];
const options = {
  products: [{ id: "blue", nameEn: "Blueberry", color: "blue" }, { id: "ling", nameEn: "Lingonberry", color: "red" }],
  sources: [{ key: "WEBSITE", label: "Website" }, { key: "FACEBOOK", label: "Facebook message" }],
  seasons: [{ id: "s26", nameFi: "Kesä", nameEn: "Summer 2026", startDate: "2026-06-01", endDate: "2026-08-31" }, { id: "s27", nameFi: "Kesä", nameEn: "Summer 2027", startDate: "2027-06-01", endDate: "2027-08-31" }],
};
type Entry = { date: string; orders: number; litres: number; salesCents: number; byProduct: Array<{ productId: string; volumeMl: number }> };
const entry = (date: string, blue: number, ling = 0): Entry => ({ date, orders: 1, litres: blue + ling, salesCents: 0, byProduct: [{ productId: "blue", volumeMl: blue }, ...(ling ? [{ productId: "ling", volumeMl: ling }] : [])] });

let container: HTMLDivElement;
let root: Root;
let requests: URL[];
let timeline: Entry[];
let empty: boolean;
let visits: Partial<NonNullable<ReportData["visits"]>>;
/** The next answers for reports, before the usual one. */
let answers: Array<() => Response | Promise<Response>>;
let downloads: Array<{ name: string; text: Promise<string> }>;

async function server(input: RequestInfo | URL): Promise<Response> {
  const url = new URL(String(input), "http://localhost");
  requests.push(url);
  if (url.pathname.endsWith("/filters")) return Response.json({ data: options });
  const answer = answers.shift();
  if (answer) return answer();
  if (url.searchParams.has("format")) return new Response(`csv ${url.search}`);
  const season = options.seasons.find(({ id }) => id === url.searchParams.get("sharedSeasonId")) ?? null;
  if (url.searchParams.get("sharedSeasonId") && !season) return Response.json({ code: "NOT_FOUND", message: "Season not found" }, { status: 404 });
  const from = season?.startDate ?? url.searchParams.get("from"); const to = season?.endDate ?? url.searchParams.get("to");
  const some = <T,>(list: T[]) => empty ? [] : list;
  return Response.json({ data: {
    meta: { from, to, season, groupBy: url.searchParams.get("groupBy"), currency: "EUR", timezone: "Europe/Helsinki" },
    sales: { fulfilledOrders: empty ? 0 : 4, fulfilledLitresMl: 40000, fulfilledSalesCents: 33050, averageOrderValueCents: 8263, deliveryFeeCents: 0, timeline: some(timeline.map((item) => url.searchParams.get("groupBy") === "month" ? { ...item, date: item.date.slice(0, 7) } : item)), productMix: some([{ productId: "ling", label: "Old name", orders: 1, litres: 10000, salesCents: 6050 }, { productId: "blue", label: "Blueberry", orders: 3, litres: 30000, salesCents: 27000 }]), methodMix: [{ method: "PICKUP", orders: 3, litres: 25000 }, { method: "DELIVERY", orders: 1, litres: 15000 }], sourceMix: some([{ source: "FACEBOOK", orders: 4, litres: 40000 }]) },
    capacity: { configuredMl: 90000, reservedMl: 30000, remainingMl: 60000, utilizationPercent: 33, rows: some(Array.from({ length: 130 }, (_, index) => ({ date: "2027-06-30", productId: `p${index}`, productName: `Berry ${index}`, configuredMl: 90000, reservedMl: 30000, remainingMl: 0, manualSoldOut: index === 0 }))) },
    payments: { recordedPaymentsCents: 5000, refundsCents: 1000, netCashCents: 4000, refundCount: 1, byMethod: some([{ method: "CASH", paymentsCents: 0, refundsCents: 1000 }, { method: "MOBILEPAY", paymentsCents: 5000, refundsCents: 0 }]), events: some([{ id: "e1", orderId: "o1", orderReference: "R-1", kind: "PAYMENT", method: "MOBILEPAY", amountCents: 5000, recordedAt: "2027-06-29T22:30:00.000Z" }, { id: "e2", orderId: "o1", orderReference: "R-1", kind: "REFUND", method: "CASH", amountCents: 1000, recordedAt: "2027-06-29T09:00:00.000Z" }]) },
    customers: { fulfilledCustomers: 1, repeatCustomers: 1, repeatRatePercent: 100, unlinkedOrders: 1, groups: some([{ key: "abcdef123456", orders: 3, litres: 30000, salesCents: 27000 }, { key: "unlinked", orders: 1, litres: 10000, salesCents: 6050 }]) },
    visits: {
      counting: true, firstDay: "2027-05-01", startedOn: "2027-05-01", lastDay: "2027-07-01", whole: true, openings: empty ? 0 : 356, reservePageOpenings: 84, reservations: 19, reservationsPer100: 23,
      timeline: some([{ date: "2027-06-25", openings: 300 }, { date: "2027-06-27", openings: 56 }]),
      byBerry: [{ productId: "blue", name: "Blueberry", openings: 67, reservations: 11 }, { productId: "ling", name: "Lingonberry", openings: 0, reservations: 8 }], withoutBerry: 17,
      bySource: [{ source: "FACEBOOK", openings: 150 }, { source: "UNKNOWN", openings: 50 }], byPage: [{ page: "HOME", openings: 272 }, { page: "RESERVE", openings: 84 }], ...visits,
    },
    ...(season ? {} : { comparison: { from: "2027-06-18", to: "2027-06-24", fulfilledSalesCents: 66100, fulfilledLitresMl: 40000, fulfilledOrders: 0, capacityUtilizationPercent: 32, openings: 330, reservePageOpenings: 84, reservations: 20 } }),
  } });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(HTMLElement.prototype, { showPopover: () => undefined, hidePopover: () => undefined });
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-07-01T09:00:00.000Z"));
  requests = []; answers = []; downloads = []; empty = false; visits = {};
  timeline = [entry("2027-06-25", 20000, 10000), entry("2027-06-27", 10000)];
  window.history.replaceState(null, "", "/admin/reports");
  const push = window.history.pushState.bind(window.history);
  vi.spyOn(window.history, "pushState").mockImplementation((...args) => { push(...args); window.dispatchEvent(new Event("popstate")); });
  const replace = window.history.replaceState.bind(window.history);
  vi.spyOn(window.history, "replaceState").mockImplementation((...args) => { replace(...args); window.dispatchEvent(new Event("popstate")); });
  vi.spyOn(globalThis, "fetch").mockImplementation(server);
  const blobs = new Map<string, Promise<string>>();
  URL.createObjectURL = (blob) => { const url = `blob:${blobs.size}`; blobs.set(url, (blob as Blob).text()); return url; };
  URL.revokeObjectURL = () => undefined;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { downloads.push({ name: this.download, text: blobs.get(this.href)! }); });
  invalidateAdminQuery("admin-report-filters");
  document.body.innerHTML = '<div id="ui-header-actions"></div>';
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const all: Access = { permissions: { sales: true, capacity: true, payments: true, customers: true, visits: true }, moduleAccess: {} };
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(20); });
async function open(search = "", access = all) {
  window.history.replaceState(null, "", `/admin/reports?${search}`);
  await act(async () => root.render(<><ReportsWorkspace {...access} /><AdminToastRegion /></>));
  await settle();
}
const address = () => Object.fromEntries(new URLSearchParams(window.location.search));
const asked = () => { const url = requests.filter(({ pathname, searchParams }) => !pathname.endsWith("/filters") && !searchParams.has("format")).at(-1)!; return { report: url.pathname.split("/").at(-1), ...Object.fromEntries(url.searchParams) }; };
const button = (name: string, within: ParentNode = document) => [...within.querySelectorAll("button")].find((item) => (item.getAttribute("aria-label") ?? item.textContent) === name);
const press = async (name: string) => { await act(async () => button(name, document.querySelector("[role=dialog]") ?? document)!.click()); await settle(); };
const field = (name: string) => { const label = [...document.querySelectorAll("[role=dialog] label")].find((item) => item.textContent === name); return label && document.getElementById((label as HTMLLabelElement).htmlFor) as HTMLInputElement | HTMLSelectElement; };
const pill = (name: string) => container.querySelector<HTMLSelectElement>(`.ui-report-filters select[aria-label="${name}"]`);
async function set(control: HTMLInputElement | HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), "value")!.set!.call(control, value);
    control.dispatchEvent(new Event(control.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
  await settle();
}
async function tab(name: string) { await act(async () => [...container.querySelectorAll<HTMLElement>(".ui-segment")].find((item) => item.textContent === name)!.querySelector("input")!.click()); await settle(); }
const figures = () => Object.fromEntries([...container.querySelectorAll(".ui-report-figures li")].map((item) => [item.querySelector("span")!.firstChild!.textContent, [item.querySelector("strong")!.textContent, item.querySelector("small")?.textContent].filter(Boolean).join(" | ").replace(/\s/g, " ")]));
const bars = () => [...container.querySelectorAll(".ui-report-chart li")].map((item) => item.querySelector(".sr-only")!.textContent);
const rows = (caption: string) => [...[...container.querySelectorAll("table")].find((table) => table.caption?.textContent === caption)!.querySelectorAll("tbody tr, tfoot tr")].map((row) => [...row.children].map((cell) => cell.textContent!.replace(/\s/g, " ")).join(" | "));

describe("the sales report", () => {
  it("shows the last seven days: figures, every day with its berries, and the table", async () => {
    await open();
    expect(asked()).toEqual({ report: "sales", from: "2027-06-25", to: "2027-07-01", groupBy: "day" });
    // Nothing to compare the orders with: the period before had none.
    expect(figures()).toEqual({ Sales: "330,50 € | −50% from 18 – 24 Jun", "Litres handed over": "40 L | Same as 18 – 24 Jun", Orders: "4", "Average order": "82,63 €" });
    expect(bars()).toEqual(["25 June: 30 L, Blueberry 20 L, Lingonberry 10 L", "26 June: 0 L", "27 June: 10 L, Blueberry", "28 June: 0 L", "29 June: 0 L", "30 June: 0 L", "1 July: 0 L"]);
    // The largest first, by the product's name today.
    expect(rows("Litres and sales by berry")).toEqual(["Blueberry | 30 | 75 % | 270 €", "Lingonberry | 10 | 25 % | 60,50 €", "Total | 40 | 100 % | 330,50 €"]);
    expect(rows("Orders and litres by handover")).toEqual(["Pickup | 3 | 25", "Delivery | 1 | 15"]);
    expect(rows("Orders and litres by source")).toEqual(["Facebook message | 4 | 40"]);
  });

  it("draws a season by week until today, with orders from outside its dates", async () => {
    timeline = [entry("2027-05-03", 5000), entry("2027-06-21", 10000)];
    await open("sharedSeasonId=s27");
    expect(asked()).toEqual({ report: "sales", sharedSeasonId: "s27", groupBy: "week" });
    expect(bars().map((text) => text!.split(",")[0])).toEqual(["Week from 3 May: 5 L", "Week from 31 May: 0 L", "Week from 7 June: 0 L", "Week from 14 June: 0 L", "Week from 21 June: 10 L", "Week from 28 June: 0 L"]);
    expect(figures().Sales).toBe("330,50 €");
  });

  it("fills in the months between two years", async () => {
    timeline = [entry("2027-01", 5000)];
    await open("from=2026-11-15&to=2027-02-02&groupBy=month");
    expect(bars().map((text) => text!.split(",")[0])).toEqual(["November 2026: 0 L", "December 2026: 0 L", "January 2027: 5 L", "February 2027: 0 L"]);
  });

  it.each([["2027-06-01", "2027-07-01", "day"], ["2027-05-31", "2027-07-01", "week"], ["2026-06-01", "2027-07-01", "month"]])("from %s to %s has a bar for each %s", async (from, to, groupBy) => {
    await open(`from=${from}&to=${to}`);
    expect(asked()).toMatchObject({ groupBy });
  });
});

describe("the filters", () => {
  it("restores everything from the address, and the file has the same filters", async () => {
    await open("sharedSeasonId=s27&from=2027-01-01&to=2027-01-07&method=PICKUP&source=FACEBOOK&productId=blue");
    expect(asked()).toEqual({ report: "sales", sharedSeasonId: "s27", groupBy: "week", method: "PICKUP", source: "FACEBOOK", productId: "blue" });
    expect([pill("Berry")!.value, pill("Handover")!.value, pill("Came through")!.value]).toEqual(["blue", "PICKUP", "FACEBOOK"]);
    expect([...pill("Came through")!.options].map(({ value }) => value)).toEqual(["", "WEBSITE", "FACEBOOK"]);

    await press("Export CSV");
    expect(downloads[0].name).toBe("metsanilo-sales-season-2027-06-01-2027-08-31.csv");
    expect({ report: "sales", ...Object.fromEntries(new URLSearchParams((await downloads[0].text).split("?")[1])) }).toEqual({ ...asked(), format: "csv" });
    expect(document.querySelector(".ui-toast")?.textContent).toContain("Sales Summer 2027 downloaded, 4 orders");

    await tab("Capacity");
    expect(address()).toEqual({ report: "capacity", sharedSeasonId: "s27", method: "PICKUP", source: "FACEBOOK", productId: "blue" });
    expect([pill("Handover"), pill("Came through")]).toEqual([null, null]);
  });

  it("keeps a chosen source that is not in the list", async () => {
    await open("source=OLD");
    expect(pill("Came through")!.selectedOptions[0].textContent).toBe("OLD");
  });

  it("changes the period only with the button, and Back returns to the one before", async () => {
    await open("groupBy=month");
    await press("Period: 25 Jun – 1 Jul");
    expect(field("Period")!.value).toBe("7");
    await set(field("Period")!, "s27");
    expect(address()).toEqual({ groupBy: "month" });
    await press("Show report");
    // The bars of the old period are not kept.
    expect(address()).toEqual({ sharedSeasonId: "s27" });
    expect(asked()).toEqual({ report: "sales", sharedSeasonId: "s27", groupBy: "week" });
    expect(button("Period: Summer 2027")).toBeTruthy();

    await press("Period: Summer 2027");
    await set(field("Period")!, "30");
    await press("Show report");
    expect(address()).toEqual({ from: "2027-06-02", to: "2027-07-01" });

    window.history.replaceState(null, "", "/admin/reports?sharedSeasonId=s27");
    await act(async () => { window.dispatchEvent(new Event("popstate")); });
    await settle();
    expect(asked()).toMatchObject({ sharedSeasonId: "s27" });
  });

  it("refuses days in the wrong order and an unfinished day", async () => {
    await open();
    await press("Period: 25 Jun – 1 Jul");
    await set(field("Period")!, "dates");
    await set(field("First day")!, "2027-07-05");
    await press("Show report");
    expect(document.querySelector("[role=dialog] [role=alert]")?.textContent).toBe("The last day must be the first day or later.");
    expect(address()).toEqual({});
    // A year being typed is not a day yet.
    await set(field("First day")!, "0002-06-05");
    expect((field("First day") as HTMLInputElement).value).toBe("0002-06-05");
    await set(field("First day")!, "2026-06-05");
    await press("Show report");
    expect(address()).toEqual({ from: "2026-06-05", to: "2027-07-01" });
    expect(button("Period: 5 Jun 2026 – 1 Jul 2027")).toBeTruthy();
  });

  it("asks nothing for a link whose last day is first, and ignores a day that does not exist", async () => {
    await open("from=2027-07-05&to=2027-07-01");
    expect(requests.every(({ pathname }) => pathname.endsWith("/filters"))).toBe(true);
    expect(container.querySelector("h2")?.textContent).toBe("The last day is before the first");
    await act(async () => { window.history.replaceState(null, "", "/admin/reports?from=2027-02-30&to=2027-07-01"); window.dispatchEvent(new Event("popstate")); });
    await settle();
    expect(asked()).toMatchObject({ from: "2027-06-25", to: "2027-07-01" });
  });

  it("has one button for all filters on a phone", async () => {
    vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined } as unknown as MediaQueryList);
    await open("productId=ling");
    expect(container.querySelector(".ui-report-filters")).toBeNull();
    await press("25 Jun – 1 Jul, Lingonberry");
    await set(field("Came through")!, "FACEBOOK");
    await set(field("Berry")!, "");
    await press("Show report");
    expect(address()).toMatchObject({ source: "FACEBOOK" });
    expect(address()).not.toHaveProperty("productId");
    expect(button("25 Jun – 1 Jul, all berries, Facebook message")).toBeTruthy();
  });
});

describe("nothing to show", () => {
  it("offers the season that runs now, and exports nothing", async () => {
    empty = true;
    await open("from=2027-03-01&to=2027-03-07");
    expect(container.querySelector(".ui-list-state")?.textContent).toContain("There are no sales from 1 to 7 March. Summer 2027 started on 1 June.");
    expect(button("Export CSV")!.disabled).toBe(true);
    empty = false;
    await press("Show this season");
    expect(asked()).toMatchObject({ sharedSeasonId: "s27" });
  });

  it("clears the filters that hide everything, and keeps the period", async () => {
    empty = true;
    await open("from=2027-03-01&to=2027-03-07&productId=ling");
    await press("Clear filters");
    expect(address()).toEqual({ from: "2027-03-01", to: "2027-03-07" });
  });

  it("says that a season does not exist", async () => {
    await open("sharedSeasonId=gone");
    expect(container.querySelector("h2")?.textContent).toBe("This season does not exist");
    await press("Choose the period");
    await set(field("Period")!, "7");
    await press("Show report");
    expect(figures().Orders).toBe("4");
  });
});

describe("failures", () => {
  it("keeps the tabs and filters when the report fails, and loads it again", async () => {
    answers = [() => Response.json({ code: "INTERNAL_ERROR", message: "SQL", correlationId: "abc" }, { status: 500 })];
    await open();
    expect(container.querySelector("[role=alert]")?.textContent).toContain("The report did not load");
    expect(button("Copy support ID")).toBeTruthy();
    expect(pill("Berry")).toBeTruthy();
    await press("Try again");
    expect(figures().Orders).toBe("4");
  });

  it("never shows an older answer that arrives late", async () => {
    let release = () => undefined as void;
    answers = [() => new Promise<Response>((resolve) => { release = () => resolve(Response.json({ data: { meta: {}, sales: { fulfilledOrders: 99 } } })); })];
    await open();
    await tab("Payments");
    await act(async () => release());
    await settle();
    expect(figures()["Number of refunds"]).toBe("1");
  });

  it("says that the file was not downloaded, and only for this report", async () => {
    await open();
    answers = [() => Response.json({ code: "INTERNAL_ERROR", message: "SQL", correlationId: "report-7f3a" }, { status: 500 })];
    await press("Export CSV");
    expect(downloads).toEqual([]);
    expect(container.textContent).toContain("The file was not downloaded.");
    expect(container.querySelector("[role=alert] details")?.textContent).toContain("Support ID report-7f3a");
    expect(container.textContent).not.toContain("SQL");
    await tab("Payments");
    expect(container.textContent).not.toContain("The file was not downloaded.");
  });
});

describe("the other reports", () => {
  it("shows a long table with the page buttons of every list, and keeps the page in the address (#1117)", async () => {
    const listed = () => rows("Litres planned, reserved and left");
    const pager = () => container.querySelector(".ui-list-pager p")?.textContent;
    await open("report=capacity");
    expect(figures()["Share reserved"]).toBe("33 % | +1 point from 18 – 24 Jun");
    expect(listed()).toHaveLength(25);
    expect(listed()[0]).toBe("30 Jun | Berry 0 | 90 L | 30 L |  | 0 LClosed");
    expect(pager()).toBe("1–25 of 130 rows");
    expect(button("Show more")).toBeUndefined();
    const asks = requests.length;
    await press("Next page");
    expect(listed()[0]).toContain("Berry 25");
    expect(address()).toMatchObject({ report: "capacity", page: "2" });
    await set(container.querySelector<HTMLSelectElement>('[aria-label="Rows per page"]')!, "100");
    expect(listed()).toHaveLength(100);
    expect(address()).toMatchObject({ pageSize: "100" });
    expect(address()).not.toHaveProperty("page");
    await press("Next page");
    expect(pager()).toBe("101–130 of 130 rows");
    // Pages come from the rows that are here already.
    expect(requests).toHaveLength(asks);
  });

  it("starts another period or report at its first page, and an old link at the last page there is (#1117)", async () => {
    await open("report=capacity&page=99");
    expect(container.querySelector(".ui-list-pager p")?.textContent).toBe("126–130 of 130 rows");
    await press("Period: 25 Jun – 1 Jul");
    await set(field("Period")!, "30");
    await press("Show report");
    expect(address()).not.toHaveProperty("page");
    expect(container.querySelector(".ui-list-pager p")?.textContent).toBe("1–25 of 130 rows");
    await press("Next page");
    await tab("Payments");
    expect(address()).not.toHaveProperty("page");
    expect(container.querySelector(".ui-list-pager")).toBeNull();
  });

  it("lists payments by the shop's own day and by method, with refunds as minus", async () => {
    await open("report=payments");
    expect(rows("Payments and refunds by payment method")).toEqual(["Cash | 0 € | −10 € | −10 €", "MobilePay | 50 € | 0 € | 50 €"]);
    expect(rows("Payments and refunds, newest first")).toEqual(["30/06/2027 | R-1 | Payment | MobilePay | 50 €", "29/06/2027 | R-1 | Refund | Cash | −10 €"]);
  });

  it("names a customer when the server sends the name (#1533)", async () => {
    answers.push(async () => {
      const { data } = await (await server("/api/admin/reports/customers?from=2027-06-25&to=2027-07-01")).json();
      data.customers.groups[0].name = "Aino Testaaja";
      return Response.json({ data });
    });
    await open("report=customers");
    expect(rows("Orders, litres and sales by customer")).toEqual(["Aino Testaaja | 3 | 30 | 270 €", "Without a customer | 1 | 10 | 60,50 €"]);
  });

  it("lists customers, and orders without one", async () => {
    await open("report=customers");
    expect(rows("Orders, litres and sales by customer")).toEqual(["Customer abcdef12 | 3 | 30 | 270 €", "Without a customer | 1 | 10 | 60,50 €"]);
  });
});

describe("the visits report", () => {
  const link = (name: string) => [...container.querySelectorAll("a")].find((item) => item.textContent === name);

  it("shows openings by day, berry, source and page beside the reservations, and says what the numbers are", async () => {
    await open("report=visits&productId=blue&method=PICKUP&source=WEBSITE");
    // The other reports keep these filters; this one has none.
    expect(asked()).toEqual({ report: "visits", from: "2027-06-25", to: "2027-07-01", groupBy: "day" });
    expect(container.querySelectorAll(".ui-report-filters > *")).toHaveLength(1);
    expect(figures()).toEqual({
      "Page openings": "356 | +8% from 18 – 24 Jun", "Reservation page opened": "84 | Same as 18 – 24 Jun",
      "Web shop reservations": "19 | −5% from 18 – 24 Jun", "Reservations per 100 openings": "23 | Reservation page",
    });
    expect(bars()).toEqual(["25 June: 300", "26 June: 0", "27 June: 56", "28 June: 0", "29 June: 0", "30 June: 0", "1 July: 0"]);
    expect(rows("Reservation page openings and reservations by berry")).toEqual(["Blueberry | 67 | 11", "Lingonberry | 0 | 8", "No berry in the link | 17 | –", "Total | 84 | 19"]);
    expect(rows("Visits from outside the shop by source")).toEqual(["Facebook | 150 | 75 %", "Unknown | 50 | 25 %"]);
    expect(rows("Openings by page")).toEqual(["Home | 272", "Reserve | 84"]);
    const about = container.querySelector(".ui-report-about")!.textContent;
    for (const words of ["not people", "the day they were made", "does not know from which source"]) expect(about).toContain(words);
    await press("Export CSV");
    expect(downloads[0].name).toBe("metsanilo-visits-2027-06-25-2027-07-01.csv");
    expect(document.body.textContent).toContain("downloaded, 356 page openings");
  });

  it("chooses only the period on a phone", async () => {
    vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined } as unknown as MediaQueryList);
    await open("report=visits&productId=blue");
    expect(container.querySelector(".ui-report-all-filters")!.textContent).toBe("25 Jun – 1 Jul");
    await act(async () => container.querySelector<HTMLElement>(".ui-report-all-filters")!.click());
    expect([...document.querySelectorAll("[role=dialog] label")].map((label) => label.textContent)).not.toContain("Berry");
    expect(document.querySelector("[role=dialog]")!.textContent).toContain("One bar for each");
  });

  it("says when counting started or stopped inside the period, and shows no number that would be wrong", async () => {
    visits = { startedOn: "2027-06-27", whole: false, reservationsPer100: null };
    await open("report=visits");
    expect(container.textContent).toContain("Not every day of this period was counted. Counting was last started on 27 June.");
    expect(figures()["Reservations per 100 openings"]).toEqual("– | Reservation page");

    visits = { counting: false, lastDay: "2027-06-28", whole: false, reservationsPer100: null };
    await open("report=visits&from=2027-06-24&to=2027-06-30");
    expect(container.textContent).toContain("Visits are not counted now. The last ones were counted on 28 June.");
    expect(link("Open Settings")!.getAttribute("href")).toBe("/admin/settings?section=storefront");
  });

  it("says why there is nothing, and leads to Settings only for those who may open it", async () => {
    empty = true;
    visits = { firstDay: "2027-06-27" };
    await open("report=visits&from=2027-06-01&to=2027-06-07");
    expect(container.textContent).toContain("No page openings were counted from 1 to 7 June. The first ones were counted on 27 June.");
    expect(button("Export CSV")!.disabled).toBe(true);

    visits = { counting: false, firstDay: null, lastDay: null };
    await open("report=visits");
    expect(container.textContent).toContain("Visits are not countedTurn on Count visits in Settings. Only later openings are counted.");
    expect(link("Open Settings")).toBeDefined();
    await open("report=visits&from=2027-06-02&to=2027-06-08", { ...all, moduleAccess: { settings: false } });
    expect(container.textContent).toContain("An admin can turn on Count visits in Settings.");
    expect(link("Open Settings")).toBeUndefined();
  });
});

describe("access", () => {
  it("opens the first report a person may read when the address names another, and links nowhere they cannot go", async () => {
    await open("report=sales", { permissions: { sales: false, capacity: true, payments: true, customers: false, visits: false }, moduleAccess: { orders: false, availability: false } });
    expect(asked().report).toBe("capacity");
    expect([...container.querySelectorAll(".ui-segment")].map((item) => item.textContent)).toEqual(["Capacity", "Payments"]);
    await tab("Payments");
    expect(container.querySelectorAll("a")).toHaveLength(0);
  });

  it("links the orders behind the figures for a person who may open them", async () => {
    await open("from=2027-06-01&to=2027-06-07&method=DELIVERY", { ...all, moduleAccess: { orders: true } });
    expect(container.querySelector(".ui-report-figures a")?.getAttribute("href")).toBe("/admin/orders?view=ALL&preset=CUSTOM&from=2027-06-01&to=2027-06-07&status=FULFILLED&archive=ALL&method=DELIVERY");
  });

  it("asks for nothing without a report to read", async () => {
    await open("", { permissions: { sales: false, capacity: false, payments: false, customers: false, visits: false } });
    expect(container.textContent).toContain("You cannot open Reports");
    expect(requests.filter(({ pathname }) => !pathname.endsWith("/filters"))).toEqual([]);
  });
});
