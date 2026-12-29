"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CalendarRange, Download, ExternalLink, RefreshCw, SlidersHorizontal } from "lucide-react";
import { AdminEmptyState, AdminLoadingState, AdminNotice, AdminPageHeader } from "../presentation";
import { DayInput } from "../shared/day-input";
import { getAdminQuery } from "../shared/query-cache";
import { canOpenAdminHref, type AdminModuleAccess } from "../shared/admin-links";
import { seasonOptionLabel, type SeasonOption } from "../seasons/season-model";
import { AdminPagination } from "../ui/admin-pagination";
import { formatDateInTimezone } from "@/lib/format";
import { readAdminResponse } from "@/app/admin/shared/admin-response";
import { parseReportsUrlState, serializeReportsUrlState, type ReportGrouping, type ReportKey, type ReportsUrlState } from "./url-state";

// The API returns only the requested report's section and its own comparison fields.
type ReportData = {
  meta: { from: string; to: string; season: { id: string; nameFi: string; nameEn: string } | null; groupBy: string; timezone: string; generatedAt: string; formulaVersion: string };
  sales?: { fulfilledOrders: number; fulfilledLitresMl: number; fulfilledSalesCents: number; averageOrderValueCents: number; deliveryFeeCents: number; cancelledOrders: number; timeline: Array<{ date: string; orders: number; litres: number; salesCents: number; deliveryCents: number }>; productMix: Array<{ label: string; orders: number; litres: number }>; methodMix: Array<{ method: string; orders: number; litres: number }>; sourceMix: Array<{ source: string; orders: number; litres: number }> };
  capacity?: { configuredMl: number; reservedMl: number; remainingMl: number; utilizationPercent: number; rows: Array<{ date: string; productId: string; productName: string; configuredMl: number; reservedMl: number; remainingMl: number; manualSoldOut: boolean }> };
  payments?: { recordedPaymentsCents: number; refundsCents: number; netCashCents: number; paymentCount: number; refundCount: number; events: Array<{ id: string; orderId: string; orderReference: string; kind: string; method: string; amountCents: number; recordedAt: string }> };
  customers?: { fulfilledCustomers: number; repeatCustomers: number; repeatRatePercent: number; unlinkedOrders: number; groups: Array<{ key: string; orders: number; litres: number; salesCents: number }> };
  comparison?: { from: string; to: string; fulfilledSalesCents?: number; fulfilledLitresMl?: number; fulfilledOrders?: number; capacityUtilizationPercent?: number };
};

const tabs: Array<{ key: ReportKey; label: string }> = [
  { key: "sales", label: "Sales and fulfilment" },
  { key: "capacity", label: "Capacity and demand" },
  { key: "payments", label: "Payments and refunds" },
  { key: "customers", label: "Customer health" },
];

const dateBasis: Record<ReportKey, string> = {
  sales: "Fulfilment date · orders handed over, sales after refunds",
  capacity: "Availability business date · configured and reserved capacity",
  payments: "Order fulfilment date · payment events attached to matching orders",
  customers: "Fulfilment date · linked orders handed over, value after refunds",
};

/** A season counts the orders assigned to it, whatever their date. */
const seasonBasis: Record<ReportKey, string> = {
  sales: "Orders that count towards this season · handed over, sales after refunds",
  capacity: "Days planned in this season's harvests · configured and reserved capacity",
  payments: "Orders that count towards this season · their payment events",
  customers: "Orders that count towards this season · linked orders handed over, value after refunds",
};

function todayInFinland() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Helsinki" }).format(new Date());
}

function addDays(date: string, amount: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

function lastDays(days: number) {
  const to = todayInFinland();
  return { from: addDays(to, -(days - 1)), to };
}

/** Each choice is a step for Back and Forward; typing a date replaces the current one. */
function updateReportUrl(patch: Partial<ReportsUrlState>, write: "pushState" | "replaceState" = "pushState") {
  const current = parseReportsUrlState(new URLSearchParams(window.location.search), lastDays(7));
  // Pass null, not window.history.state: with its own state Next would skip updating useSearchParams.
  window.history[write](null, "", `${window.location.pathname}?${serializeReportsUrlState({ ...current, ...patch })}`);
}

function money(cents: number) {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" }).format(cents / 100);
}

function litres(ml: number) {
  return `${(ml / 1000).toLocaleString("en-GB", { maximumFractionDigits: 1 })} L`;
}

/** Drill-down links show only for modules the user can open (#604 C4). */
export function ReportsWorkspace({ permissions, moduleAccess = {} }: { permissions: Record<ReportKey, boolean>; moduleAccess?: AdminModuleAccess }) {
  const allowedTabs = tabs.filter((tab) => permissions[tab.key]);
  const { report: requestedReport, sharedSeasonId: seasonId, from, to, groupBy, productId, method, source } = parseReportsUrlState(useSearchParams(), lastDays(7));
  const report = useMemo(() => tabs.find((tab) => tab.key === requestedReport && permissions[tab.key])?.key ?? tabs.find((tab) => permissions[tab.key])?.key ?? "sales", [permissions, requestedReport]);
  const [products, setProducts] = useState<Array<{ id: string; nameEn: string }>>([]);
  const [seasons, setSeasons] = useState<SeasonOption[]>([]);
  const [sources, setSources] = useState<Array<{ key: string; label: string }>>([]);
  const [optionsFailed, setOptionsFailed] = useState(false);
  const [loaded, setLoaded] = useState<{ report: ReportKey; data: ReportData } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [seasonMissing, setSeasonMissing] = useState(false);
  const requestId = useRef(0);
  const invalidRange = !seasonId && from > to;

  const query = useMemo(() => {
    const params = new URLSearchParams(seasonId ? { sharedSeasonId: seasonId, groupBy } : { from, to, groupBy });
    if (productId) params.set("productId", productId);
    if (method) params.set("method", method);
    if (source) params.set("source", source);
    return params.toString();
  }, [from, groupBy, method, productId, seasonId, source, to]);

  useEffect(() => {
    // Report filters have their own endpoint, so report readers need no catalog access.
    void getAdminQuery<{ products: Array<{ id: string; nameEn: string }>; seasons: SeasonOption[]; sources: Array<{ key: string; label: string }> }>("/api/admin/reports/filters", "admin-report-filters", "Unable to load report filters")
      .then((result) => {
        if (result.ok) { setProducts(result.data.products); setSeasons(result.data.seasons); setSources(result.data.sources); }
        else setOptionsFailed(true);
      });
  }, []);

  const load = useCallback(async () => {
    if (!permissions[report]) return;
    if (invalidRange) {
      setLoading(false);
      setError("Start date must be on or before end date.");
      return;
    }
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError("");
    setSeasonMissing(false);
    try {
      const response = await fetch(`/api/admin/reports/${report}?${query}`, { cache: "no-store" });
      const body = await readAdminResponse(response);
      if (response.status === 404 && seasonId && currentRequest === requestId.current) setSeasonMissing(true);
      if (!response.ok) throw new Error(body.message ?? "Report unavailable");
      if (currentRequest === requestId.current) setLoaded({ report, data: body.data });
    } catch (caught) {
      if (currentRequest === requestId.current) setError(caught instanceof Error ? caught.message : "Report unavailable");
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, [invalidRange, permissions, query, report, seasonId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const season = seasons.find((option) => option.id === seasonId);
  const selectedProduct = products.find((product) => product.id === productId)?.nameEn;
  const sourceLabel = (key: string) => sources.find((option) => option.key === key)?.label ?? key;
  const relevantFilters = [
    season ? seasonOptionLabel(season) : seasonId ? "Selected season" : `${from}–${to}`,
    report === "sales" ? `Grouped by ${groupBy}` : null,
    selectedProduct ?? (productId ? "Selected product" : "All products"),
    report !== "capacity" ? (method || "All fulfilment methods") : null,
    report !== "capacity" ? (source ? sourceLabel(source) : "All sources") : null,
  ].filter(Boolean).join(" · ");

  if (!allowedTabs.length) {
    return <main className="shell admin-report-shell"><AdminPageHeader eyebrow="Operations insight" title="Reports" description="Period-based operational reporting." /><AdminEmptyState title="No report access" description="Ask an administrator for access to at least one reporting lens." /></main>;
  }

  return <main className="shell admin-report-shell">
    <AdminPageHeader eyebrow="Operations insight" title="Reports" description="Choose a period or a season, then inspect fulfilment, capacity, cash events, or customer return using the same applied filters." meta={<span className="admin-report-asof">Europe/Helsinki · EUR · reporting-v2</span>} actions={<button className="btn btn-secondary" type="button" onClick={() => void load()} disabled={loading || invalidRange}><RefreshCw aria-hidden="true" />{loading ? "Refreshing…" : "Refresh"}</button>} />

    <section className="admin-report-filterbar" aria-label="Report filters">
      <div className="admin-report-filter-title"><SlidersHorizontal aria-hidden="true" /><span>Period</span></div>
      <div className="admin-report-presets" aria-label="Period presets"><button type="button" onClick={() => updateReportUrl({ sharedSeasonId: "", ...lastDays(7) })}>7 days</button><button type="button" onClick={() => updateReportUrl({ sharedSeasonId: "", ...lastDays(30) })}>30 days</button></div>
      <label><span>Season</span><select value={seasonId} onChange={(event) => updateReportUrl({ sharedSeasonId: event.target.value })}><option value="">By dates</option>{seasonId && !season && <option value={seasonId}>{seasonMissing ? "Season not available" : "Selected season"}</option>}{seasons.map((option) => <option key={option.id} value={option.id}>{seasonOptionLabel(option)}</option>)}</select></label>
      {!seasonId && <><label><span>From</span><DayInput value={from} max={to} onDay={(from) => { if (from) updateReportUrl({ from }, "replaceState"); }} /></label>
      <label><span>To</span><DayInput value={to} min={from} onDay={(to) => { if (to) updateReportUrl({ to }, "replaceState"); }} /></label></>}
      {report === "sales" && <label><span>Group by</span><select value={groupBy} onChange={(event) => updateReportUrl({ groupBy: event.target.value as ReportGrouping })}><option value="day">Day</option><option value="week">Week</option><option value="month">Month</option></select></label>}
      <label><span>Product</span><select value={productId} onChange={(event) => updateReportUrl({ productId: event.target.value })}><option value="">All products</option>{productId && !selectedProduct && <option value={productId}>Selected product</option>}{products.map((product) => <option key={product.id} value={product.id}>{product.nameEn}</option>)}</select></label>
      {report !== "capacity" && <label><span>Fulfilment</span><select value={method} onChange={(event) => updateReportUrl({ method: event.target.value })}><option value="">All methods</option><option value="PICKUP">Pickup</option><option value="DELIVERY">Delivery</option></select></label>}
      {report !== "capacity" && <label><span>Source</span><select value={source} onChange={(event) => updateReportUrl({ source: event.target.value })}><option value="">All sources</option>{source && !sources.some(({ key }) => key === source) && <option value={source}>{source}</option>}{sources.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}</select></label>}
      <div className="admin-report-applied"><CalendarRange aria-hidden="true" /><span><strong>Applied instantly</strong>{relevantFilters}</span></div>
    </section>

    {invalidRange && <AdminNotice tone="error" live>Start date must be on or before end date.</AdminNotice>}
    {optionsFailed && <AdminNotice tone="warning" live>Season, product and source options could not be loaded, so you cannot choose them here. Reload the page to try again.</AdminNotice>}

    <nav className="admin-report-tabs" role="tablist" aria-label="Report lenses">{allowedTabs.map((tab) => <button key={tab.key} type="button" role="tab" aria-selected={report === tab.key} className={report === tab.key ? "is-active" : ""} onClick={() => updateReportUrl({ report: tab.key })}>{tab.label}</button>)}</nav>
    {loading ? <AdminLoadingState label="Assembling the period report…" /> : seasonMissing ? <AdminEmptyState title="Season not available" description="This link names a season that does not exist in this shop. Choose another season or a date period above." /> : error ? <AdminEmptyState title="Report unavailable" description={error} /> : loaded?.report === report ? <ReportContent moduleAccess={moduleAccess} report={report} data={loaded.data} query={query} filterSummary={relevantFilters} /> : null}
  </main>;
}

/**
 * Orders link for a fulfilled-order metric: the applied season or dates and report filters plus the metric's basis,
 * picked-up, delivered and refunded orders, including archived ones as the report does.
 */
export function reportOrdersHref(reportQuery: string) {
  const applied = new URLSearchParams(reportQuery);
  const seasonId = applied.get("sharedSeasonId");
  const period: Record<string, string> = seasonId ? { sharedSeasonId: seasonId } : { preset: "CUSTOM", from: applied.get("from") ?? "", to: applied.get("to") ?? "" };
  const params = new URLSearchParams({ view: "ALL", ...period, status: "FULFILLED", archive: "ALL" });
  for (const key of ["productId", "method", "source"]) {
    const value = applied.get(key);
    if (value) params.set(key, value);
  }
  return `/admin/orders?${params}`;
}

function ReportContent({ report, data, query, filterSummary, moduleAccess }: { report: ReportKey; data: ReportData; query: string; filterSummary: string; moduleAccess: AdminModuleAccess }) {
  const ordersHref = reportOrdersHref(query);
  return <section className="admin-report-content">
    <div className="admin-report-toolbar"><div><strong>Applied result</strong><span>{filterSummary}</span><small>{(data.meta.season ? seasonBasis : dateBasis)[report]} · Refreshed {new Date(data.meta.generatedAt).toLocaleString("en-GB", { timeZone: data.meta.timezone })}</small></div><a className="btn btn-secondary" href={`/api/admin/reports/${report}?${query}&format=csv`} download={`metsanilo-${report}-${data.meta.season ? "season-" : ""}${data.meta.from}-${data.meta.to}.csv`}><Download aria-hidden="true" />Export filtered CSV</a></div>

    {report === "sales" && data.sales && <><MetricLedger moduleAccess={moduleAccess} items={[{ label: "Fulfilled litres", value: litres(data.sales.fulfilledLitresMl), comparison: data.comparison && delta(data.sales.fulfilledLitresMl, data.comparison.fulfilledLitresMl), href: ordersHref }, { label: "Fulfilled sales", value: money(data.sales.fulfilledSalesCents), comparison: data.comparison && delta(data.sales.fulfilledSalesCents, data.comparison.fulfilledSalesCents), href: ordersHref }, { label: "Fulfilled orders", value: String(data.sales.fulfilledOrders), comparison: data.comparison && delta(data.sales.fulfilledOrders, data.comparison.fulfilledOrders), href: ordersHref }, { label: "Average order value", value: money(data.sales.averageOrderValueCents), href: ordersHref }]} /><div className="admin-report-grid"><Panel title="Fulfilment over time"><Bars rows={data.sales.timeline.map((row) => ({ label: row.date, value: row.litres / 1000, suffix: " L" }))} empty="No fulfilled orders in this period." /></Panel><Panel title="Fulfilment mix"><Mix rows={data.sales.methodMix.map((row) => ({ label: row.method === "PICKUP" ? "Pickup" : "Delivery", value: row.litres / 1000 }))} empty="No fulfilled pickup or delivery volume." /></Panel></div><Panel title="Order source"><Mix rows={data.sales.sourceMix.map((row) => ({ label: row.source, value: row.orders, suffix: " orders" }))} empty="No fulfilled order sources in this period." /></Panel></>}

    {report === "capacity" && data.capacity && <><MetricLedger moduleAccess={moduleAccess} items={[{ label: "Configured", value: litres(data.capacity.configuredMl), href: "/admin/availability" }, { label: "Reserved", value: litres(data.capacity.reservedMl), href: "/admin/availability" }, { label: "Remaining", value: litres(data.capacity.remainingMl), href: "/admin/availability" }, { label: "Utilisation", value: `${data.capacity.utilizationPercent}%`, comparison: pointDelta(data.capacity.utilizationPercent, data.comparison?.capacityUtilizationPercent), href: "/admin/availability" }]} /><CapacityRecords rows={data.capacity.rows} /></>}

    {report === "payments" && data.payments && <><MetricLedger moduleAccess={moduleAccess} items={[{ label: "Payments recorded", value: money(data.payments.recordedPaymentsCents) }, { label: "Refunds recorded", value: money(data.payments.refundsCents) }, { label: "Net cash events", value: money(data.payments.netCashCents) }, { label: "Refund count", value: String(data.payments.refundCount) }]} /><Panel title="Payment event drill-down"><ReportTable headers={["Recorded", "Order", "Kind", "Method", "Amount"]} rows={data.payments.events.map((event) => [formatDateInTimezone(event.recordedAt, data.meta.timezone), (canOpenAdminHref("/admin/orders", moduleAccess) ? <Link key={event.id} href={`/admin/orders/${event.orderId}`}>{event.orderReference}<ExternalLink aria-hidden="true" /></Link> : event.orderReference), event.kind, event.method, money(event.amountCents)])} empty="No payment or refund events are attached to orders in this period." /></Panel><Panel title="Recognition basis"><p className="admin-report-copy">Payments are cash events attached to orders {data.meta.season ? "that count towards the season" : "whose fulfilment date matches the period"}. Refunds are also taken off fulfilled sales; the litres of a refunded order still count.</p></Panel></>}

    {report === "customers" && data.customers && <><MetricLedger moduleAccess={moduleAccess} items={[{ label: "Fulfilled customers", value: String(data.customers.fulfilledCustomers), href: "/admin/customers" }, { label: "Repeat in period", value: String(data.customers.repeatCustomers), href: "/admin/customers" }, { label: "Repeat rate", value: `${data.customers.repeatRatePercent}%`, href: "/admin/customers" }, { label: "Unlinked orders", value: String(data.customers.unlinkedOrders), href: ordersHref }]} /><Panel title="Customer drill-down"><ReportTable headers={["Customer", "Fulfilled orders", "Volume", "Value"]} rows={data.customers.groups.map((group) => [group.key === "unlinked" ? "Unlinked identity" : (canOpenAdminHref("/admin/customers", moduleAccess) ? <Link key={group.key} href={`/admin/customers/${group.key}`}>Customer {group.key.slice(0, 8)}<ExternalLink aria-hidden="true" /></Link> : `Customer ${group.key.slice(0, 8)}`), String(group.orders), litres(group.litres), money(group.salesCents)])} empty="No fulfilled customer activity in this period." /></Panel><Panel title="Recognition basis"><p className="admin-report-copy">Repeat rate means more than one fulfilled order within this selected period. Unlinked identities are excluded from fulfilled-customer counts and shown separately.</p></Panel></>}
  </section>;
}

const CAPACITY_CHART_LIMIT = 31;

function CapacityRecords({ rows }: { rows: NonNullable<ReportData["capacity"]>["rows"] }) {
  const [requestedPage, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  // New filters can return fewer rows; stay on the last page that exists.
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(rows.length / limit)));
  const chartRows = rows.slice(0, CAPACITY_CHART_LIMIT);
  const pageRows = rows.slice((page - 1) * limit, page * limit);
  return <>
    <Panel title="Capacity by business date">{rows.length ? <>
      {rows.length > chartRows.length && <p className="admin-report-copy">Showing the first {chartRows.length} of {rows.length} records, by date and product. Capacity records below and the CSV export list every record.</p>}
      <div className="admin-capacity-ribbon">{chartRows.map((row) => <div className="admin-capacity-lane" key={`${row.date}-${row.productId}`} title={`${row.date} · ${row.productName}: ${litres(row.reservedMl)} reserved of ${litres(row.configuredMl)}`}><span>{row.date.slice(5)}</span><i style={{ width: `${row.configuredMl ? Math.min(100, (row.reservedMl / row.configuredMl) * 100) : 0}%` }} /><small>{row.manualSoldOut ? "Manual sold-out" : `${litres(row.remainingMl)} left`}</small></div>)}</div>
    </> : <ReportEmpty>No capacity rows in this period.</ReportEmpty>}</Panel>
    <Panel title="Capacity records">
      <ReportTable headers={["Date", "Product", "Configured", "Reserved", "Remaining"]} rows={pageRows.map((row) => [row.date, row.productName, litres(row.configuredMl), litres(row.reservedMl), `${litres(row.remainingMl)}${row.manualSoldOut ? " · manual sold-out" : ""}`])} empty="No capacity records match these filters." />
      {rows.length > 0 && <AdminPagination page={page} limit={limit} total={rows.length} onPageChange={setPage} onLimitChange={(next) => { setLimit(next); setPage(1); }} itemLabel="records" />}
    </Panel>
  </>;
}

function delta(current: number, previous: number | undefined) {
  if (!previous) return "No prior-period baseline";
  const change = Math.round(((current - previous) / Math.abs(previous)) * 100);
  return `${change >= 0 ? "+" : ""}${change}%`;
}

function pointDelta(current: number, previous: number | undefined) {
  if (previous === undefined) return undefined;
  const change = Math.round((current - previous) * 10) / 10;
  return `${change >= 0 ? "+" : ""}${change} pp`;
}

type MetricItem = { label: string; value: string; comparison?: string; href?: string };
function MetricLedger({ items, moduleAccess }: { items: MetricItem[]; moduleAccess: AdminModuleAccess }) {
  return <div className="admin-report-ledger">{items.map((item) => <div key={item.label}><span>{item.label}</span><strong>{item.value}</strong>{item.comparison && <small className="admin-report-comparison">{item.comparison} vs previous period</small>}{item.href && canOpenAdminHref(item.href, moduleAccess) && <Link href={item.href}>Open records<ExternalLink aria-hidden="true" /></Link>}</div>)}</div>;
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section className="admin-report-panel"><div className="admin-report-panel-heading"><h2>{title}</h2><span>Applied period</span></div>{children}</section>;
}

function ReportEmpty({ children }: { children: ReactNode }) {
  return <div className="admin-report-empty">{children}</div>;
}

function Bars({ rows, empty }: { rows: Array<{ label: string; value: number; suffix?: string }>; empty: string }) {
  if (!rows.length || rows.every((row) => row.value === 0)) return <ReportEmpty>{empty}</ReportEmpty>;
  const max = Math.max(1, ...rows.map((row) => row.value));
  return <div className="admin-report-bars">{rows.map((row) => <div key={row.label}><div className="admin-report-bar-value">{row.value.toLocaleString("en-GB", { maximumFractionDigits: 1 })}{row.suffix}</div><i style={{ height: `${Math.max(8, (row.value / max) * 100)}%` }} /><span>{row.label}</span></div>)}</div>;
}

function Mix({ rows, empty }: { rows: Array<{ label: string; value: number; suffix?: string }>; empty: string }) {
  if (!rows.length || rows.every((row) => row.value === 0)) return <ReportEmpty>{empty}</ReportEmpty>;
  const max = Math.max(1, ...rows.map((row) => row.value));
  return <div className="admin-report-mix">{rows.map((row) => <div key={row.label}><div><span>{row.label}</span><strong>{row.value.toLocaleString("en-GB", { maximumFractionDigits: 1 })}{row.suffix ?? " L"}</strong></div><b><i style={{ width: `${(row.value / max) * 100}%` }} /></b></div>)}</div>;
}

function ReportTable({ headers, rows, empty }: { headers: string[]; rows: ReactNode[][]; empty: string }) {
  if (!rows.length) return <ReportEmpty>{empty}</ReportEmpty>;
  return <div className="admin-report-table"><div className="admin-report-table-row admin-report-table-head">{headers.map((header) => <span key={header}>{header}</span>)}</div>{rows.map((row, rowIndex) => <div className="admin-report-table-row" key={rowIndex}>{row.map((cell, cellIndex) => <span key={cellIndex} data-label={headers[cellIndex]}>{cell}</span>)}</div>)}</div>;
}
