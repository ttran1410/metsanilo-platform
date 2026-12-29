import type { Meta, StoryObj } from "@storybook/react";
import { addCalendarDays } from "@/lib/calendar-date";
import { shopToday } from "../orders/list/orders-url-state";
import type { ReportData, ReportOptions } from "../reports/report-model";
import { ReportsWorkspace } from "../reports/reports-workspace";
import { invalidateAdminQuery } from "../shared/query-cache";
import { adminFont } from "./admin-font";
import { AdminToastRegion } from "./admin-messages";
import "./admin-menu.css";

const today = shopToday();
const options: ReportOptions = {
  products: [{ id: "blueberry", nameEn: "Blueberry", color: "blue" }, { id: "lingonberry", nameEn: "Lingonberry", color: "red" }, { id: "raspberry", nameEn: "Raspberry", color: "pink" }, { id: "cloudberry", nameEn: "Cloudberry", color: "amber" }],
  sources: [{ key: "WEBSITE", label: "Website" }, { key: "PHONE", label: "Phone" }, { key: "FACEBOOK", label: "Facebook message" }],
  seasons: [{ id: "now", nameFi: "Talvi", nameEn: "Winter 2026", startDate: addCalendarDays(today, -40), endDate: addCalendarDays(today, 30) }, { id: "old", nameFi: "Kesä", nameEn: "Summer 2025", startDate: "2025-06-01", endDate: "2025-08-31" }],
};
const CENTS: Record<string, number> = { blueberry: 770, lingonberry: 670, raspberry: 1069, cloudberry: 1760 };
const DAYS = [[40, 25, 15, 10], [70, 40, 30, 15], [20, 10, 5, 0], [0, 0, 0, 0], [30, 25, 10, 10], [55, 45, 20, 20], [25, 15, 5, 5]];

/** Plays the server, because Storybook has none. */
function server({ empty = false, fails = false, waits = false } = {}) {
  return () => {
    invalidateAdminQuery("admin-report-filters");
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const url = new URL(String(input), window.location.origin);
      if (!url.pathname.startsWith("/api/admin/reports/")) return original(input, init);
      if (url.pathname.endsWith("/filters")) return Response.json({ data: options });
      if (waits) return new Promise(() => {});
      if (fails) return Response.json({ code: "INTERNAL_ERROR", message: "Failed", correlationId: "story-7f3a" }, { status: 500 });
      if (url.searchParams.has("format")) return new Response("Date\n");
      const season = options.seasons.find(({ id }) => id === url.searchParams.get("sharedSeasonId")) ?? null;
      const from = season?.startDate ?? url.searchParams.get("from")!; const to = season?.endDate ?? url.searchParams.get("to")!;
      const step = { day: 1, week: 7, month: 31 }[url.searchParams.get("groupBy") ?? "day"] ?? 1;
      const dates: string[] = [];
      for (let date = from; date <= to && date <= today && !empty; date = addCalendarDays(date, step)) dates.push(step === 31 ? date.slice(0, 7) : step === 7 ? addCalendarDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7)) : date);
      const timeline = dates.flatMap((date, index) => {
        const byProduct = options.products.map(({ id }, berry) => ({ productId: id, volumeMl: DAYS[index % 7][berry] * 1000 })).filter(({ volumeMl }) => volumeMl > 0);
        const litres = byProduct.reduce((sum, { volumeMl }) => sum + volumeMl, 0);
        return litres ? [{ date, orders: Math.round(litres / 7500), litres, salesCents: litres, deliveryCents: 0, byProduct }] : [];
      });
      const productMix = options.products.map(({ id, nameEn }) => { const litres = timeline.reduce((sum, { byProduct }) => sum + (byProduct.find(({ productId }) => productId === id)?.volumeMl ?? 0), 0); return { productId: id, label: nameEn, orders: Math.round(litres / 7500), litres, salesCents: litres / 1000 * CENTS[id] }; }).filter(({ litres }) => litres > 0);
      const total = (key: "litres" | "salesCents" | "orders") => productMix.reduce((sum, item) => sum + item[key], 0);
      const rows = empty ? [] : dates.flatMap((date, index) => options.products.map(({ id, nameEn }, berry) => { const reservedMl = DAYS[index % 7][berry] * 1000; return { date, productId: id, productName: nameEn, configuredMl: 80000, reservedMl, remainingMl: index === 3 ? 0 : 80000 - reservedMl, manualSoldOut: index === 3 }; }));
      const sum = (key: "configuredMl" | "reservedMl" | "remainingMl") => rows.reduce((all, row) => all + row[key], 0);
      const events = empty ? [] : [["PAYMENT", "CASH", 4800], ["REFUND", "MOBILEPAY", 1000], ["PAYMENT", "MOBILEPAY", 8850], ["PAYMENT", "CARD", 4000]].map(([kind, method, amountCents], index) => ({ id: `e${index}`, orderId: `o${index}`, orderReference: `R-10000${index}`, kind: kind as "PAYMENT", method: method as "CASH", amountCents: Number(amountCents), recordedAt: `${addCalendarDays(today, -index)}T09:00:00.000Z` }));
      const groups = empty ? [] : [["3f9a81c2-1", 3, 25000, 21000], ["a07be4d1-2", 1, 5000, 4000], ["unlinked", 2, 10000, 7700]].map(([key, orders, litres, salesCents]) => ({ key: String(key), orders: Number(orders), litres: Number(litres), salesCents: Number(salesCents), firstFulfilledDate: from }));
      const data: ReportData = {
        meta: { from, to, season, groupBy: "day", currency: "EUR", timezone: "Europe/Helsinki", generatedAt: new Date().toISOString(), formulaVersion: "reporting-v2" },
        sales: { fulfilledOrders: total("orders"), fulfilledLitresMl: total("litres"), fulfilledSalesCents: total("salesCents"), averageOrderValueCents: total("orders") ? Math.round(total("salesCents") / total("orders")) : 0, deliveryFeeCents: 0, cancelledOrders: 0, timeline, productMix, methodMix: [{ method: "PICKUP", orders: 51, litres: 385000 }, { method: "DELIVERY", orders: 21, litres: 160000 }], sourceMix: [{ source: "PHONE", orders: 20, litres: 150000 }, { source: "WEBSITE", orders: 44, litres: 335000 }, { source: "FACEBOOK", orders: 8, litres: 60000 }] },
        capacity: { rows: rows as NonNullable<ReportData["capacity"]>["rows"], configuredMl: sum("configuredMl"), reservedMl: sum("reservedMl"), remainingMl: sum("remainingMl"), utilizationPercent: 24 },
        payments: { recordedPaymentsCents: 17650, refundsCents: 1000, netCashCents: 16650, paymentCount: 3, refundCount: 1, byMethod: empty ? [] : [{ method: "CASH", paymentsCents: 4800, refundsCents: 0 }, { method: "MOBILEPAY", paymentsCents: 8850, refundsCents: 1000 }, { method: "CARD", paymentsCents: 4000, refundsCents: 0 }], events },
        customers: { fulfilledCustomers: 2, repeatCustomers: 1, repeatRatePercent: 50, unlinkedOrders: 2, groups },
        ...(season ? {} : { comparison: { from: addCalendarDays(from, -7), to: addCalendarDays(from, -1), fulfilledSalesCents: 436000, fulfilledLitresMl: 590000, fulfilledOrders: 72, capacityUtilizationPercent: 31 } }),
      };
      return Response.json({ data });
    };
    return () => { window.fetch = original; };
  };
}

const meta = {
  title: "Admin / Reports", component: ReportsWorkspace,
  parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/admin/reports" } } },
  args: { permissions: { sales: true, capacity: true, payments: true, customers: true }, moduleAccess: {} },
  beforeEach: server(),
  decorators: [(Story) => <><div className={`admin-app ${adminFont.variable}`}><header className="ui-shell-header" style={{ margin: 0 }}><div className="ui-header-row"><h1 className="ui-header-title">Reports</h1><div id="ui-header-actions" className="ui-header-actions" /></div></header><div className="ui-shell-content" style={{ margin: 0 }}><Story /></div></div><AdminToastRegion className={adminFont.variable} /></>],
} satisfies Meta<typeof ReportsWorkspace>;
export default meta;
type Story = StoryObj<typeof meta>;
const at = (query: Record<string, string>): Story["parameters"] => ({ nextjs: { appDirectory: true, navigation: { pathname: "/admin/reports", query } } });
export const Sales: Story = {};
export const Month: Story = { parameters: at({ from: addCalendarDays(today, -29), to: today }) };
export const Season: Story = { parameters: at({ sharedSeasonId: "now" }) };
export const Capacity: Story = { parameters: at({ report: "capacity" }) };
export const Payments: Story = { parameters: at({ report: "payments" }) };
export const Customers: Story = { parameters: at({ report: "customers" }) };
export const Nothing: Story = { beforeEach: server({ empty: true }) };
export const Loading: Story = { beforeEach: server({ waits: true }) };
export const DidNotLoad: Story = { beforeEach: server({ fails: true }) };
/** Staff read only the capacity report and open no other module from it. */
export const Staff: Story = { args: { permissions: { sales: false, capacity: true, payments: false, customers: false }, moduleAccess: { orders: false, availability: false, customers: false } } };
