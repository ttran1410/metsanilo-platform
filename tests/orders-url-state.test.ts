import { describe, expect, it } from "vitest";
import { dayOfTabs, ORDERS_ADDRESS, ordersQuery, ordersTitle, parseWorkspaceMode, presetDates, resolveOrders } from "@/app/admin/orders/list/orders-url-state";
import { shopToday } from "@/app/admin/shared/shop-location";
import { parseAdminListAddress } from "@/app/admin/shared/use-admin-list";

const resolve = (query: string, canReadPayments = true) => resolveOrders(parseAdminListAddress(new URLSearchParams(query), ORDERS_ADDRESS), canReadPayments);
const asked = (query: string, canReadPayments = true) => Object.fromEntries(new URLSearchParams(ordersQuery(resolve(query, canReadPayments))));
const today = { from: shopToday(), to: shopToday() };
const byStage = { sort: "stage", direction: "asc", archived: "false" };
const byDay = { sort: "fulfillment", direction: "desc", archived: "false" };

describe("Orders address", () => {
  it.each([
    ["", { ...today, ...byStage }],
    ["view=NEEDS_CONFIRMATION", { status: "NEW", ...byDay, direction: "asc" }],
    ["view=IN_PROGRESS", { ...today, status: "IN_PROGRESS", ...byStage }],
    ["view=READY", { ...today, status: "READY_STAGE", ...byStage }],
    ["view=UNPAID", { unpaid: "true", ...byDay }],
    ["view=ALL", byDay],
    ["view=ALL&preset=TODAY", { ...today, ...byStage }],
    ["view=ALL&status=NEW,READY&archive=ALL", { status: "NEW,READY", sort: "fulfillment", direction: "desc" }],
  ])("asks for the tab at “%s”", (query, expected) => expect(asked(query)).toEqual(expected));

  // The dashboard, header, reports, availability and people's own bookmarks hold these.
  it.each([
    ["view=triage", { triage: "true", ...byDay }],
    ["view=IDENTITY_REVIEW", { identityReview: "true", ...byDay }],
    ["view=PICKUP_TODAY", { ...today, fulfillmentMethod: "PICKUP", ...byStage }],
    ["view=DELIVERY_TODAY", { ...today, fulfillmentMethod: "DELIVERY", ...byStage }],
    ["view=DELIVERY_TODAY&preset=TOMORROW", { ...presetDates("TOMORROW"), fulfillmentMethod: "DELIVERY", ...byStage }],
    ["view=ARCHIVED", { ...byDay, archived: "true" }],
    ["view=TODAY&status=FULFILLED&archive=ALL", { ...today, status: "FULFILLED", sort: "stage", direction: "asc" }],
    ["view=NEEDS_CONFIRMATION&status=NEW&mode=TABLE", { status: "NEW", ...byDay, direction: "asc" }],
    ["view=ALL&preset=CUSTOM&from=2026-08-01&to=2026-08-07&source=PHONE&entry=HISTORICAL_ONLY", { from: "2026-08-01", to: "2026-08-07", source: "PHONE", historicalEntry: "true", ...byDay }],
  ])("keeps the older link “%s” working", (query, expected) => expect(asked(query)).toEqual(expected));

  it("ignores what it does not know, and payment data for people without access", () => {
    for (const status of ["DROPPED", "constructor", ",", "new"]) expect(asked(`status=${status}`), status).toEqual({ ...today, ...byStage });
    for (const status of ["NEW,DROPPED", "NEW,"]) expect(asked(`status=${status}`), status).toEqual({ ...today, ...byStage, status: "NEW" });
    expect(asked("view=unknown&preset=bad&from=yesterday&productId=%3Cb%3E&sort=drop")).toEqual({ ...today, ...byStage });
    expect(asked("view=UNPAID&sort=-payment", false)).toEqual({ ...today, ...byStage });
    expect(asked("view=UNPAID&sort=-payment")).toEqual({ unpaid: "true", archived: "false", sort: "payment", direction: "desc" });
    expect(parseWorkspaceMode(new URLSearchParams("mode=popup"))).toBe("TABLE");
  });

  it("opens older links to Delivery where the filter shows the same orders (#1168)", () => {
    const view = (query: string) => { const { view, filters: { method } } = resolve(query); return [view, method]; };
    expect(["view=DELIVERY_TODAY", "view=DELIVERY_TODAY&preset=TODAY"].map(view)).toEqual([["TODAY", "DELIVERY"], ["TODAY", "DELIVERY"]]);
    expect(["view=DELIVERY_TODAY&preset=TOMORROW", "view=DELIVERY_TODAY&from=2026-08-01&to=2026-08-01"].map(view)).toEqual([["ALL", "DELIVERY"], ["ALL", "DELIVERY"]]);
  });

  // #1019: In progress and Ready keep the day somebody chose. All orders is no such day (#1168).
  it.each([
    ["", {}, today],
    ["view=NEEDS_CONFIRMATION", {}, today],
    ["view=UNPAID", {}, today],
    ["view=ALL", {}, today],
    ["view=ALL&preset=ALL", {}, today],
    ["view=ALL&preset=TODAY", {}, today],
    ["view=NEEDS_CONFIRMATION&preset=TODAY", {}, today],
    ["view=ALL&preset=TOMORROW", { preset: "TOMORROW" }, presetDates("TOMORROW")],
    ["view=READY&preset=ALL", { preset: "ALL" }, { from: "", to: "" }],
    ["view=READY&from=2026-08-01&to=2026-08-07", { preset: "CUSTOM", from: "2026-08-01", to: "2026-08-07" }, { from: "2026-08-01", to: "2026-08-07" }],
  ])("gives the day tabs the day chosen at “%s”", (query, filters, days) => expect(dayOfTabs(resolve(query))).toEqual({ filters: { preset: "", from: "", to: "", ...filters }, days }));

  it("starts weeks on Monday, also on a Sunday and across a year", () => {
    expect(presetDates("THIS_WEEK", "2027-01-03")).toEqual({ from: "2026-12-28", to: "2027-01-03" });
    expect(presetDates("THIS_WEEK", "2026-12-28")).toEqual({ from: "2026-12-28", to: "2027-01-03" });
    expect(presetDates("LAST_WEEK", "2026-12-28")).toEqual({ from: "2026-12-21", to: "2026-12-27" });
    expect(presetDates("TOMORROW", "2026-12-31")).toEqual({ from: "2027-01-01", to: "2027-01-01" });
  });

  it("names the page after what it shows", () => {
    const title = (query: string) => ordersTitle(new URLSearchParams(query), true);
    expect(["", "view=NEEDS_CONFIRMATION", "view=UNPAID", "mode=KANBAN", "mode=TERMINAL", "mode=DELIVERIES"].map(title)).toEqual(["Orders", "To confirm", "Unpaid orders", "Packing", "Pickup desk", "Deliveries today"]);
    // Without payment access the link to Unpaid shows Today (#993).
    expect(ordersTitle(new URLSearchParams("view=UNPAID"), false)).toBe("Orders");
  });
});
