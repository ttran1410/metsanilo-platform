"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CalendarDays, CalendarX2, ChevronDown, CircleAlert, Download, EyeOff, Inbox, Lock } from "lucide-react";
import { VISIT_PAGE_NAMES, VISIT_SOURCE_NAMES } from "@/domain/visit-names";
import { formatDateInTimezone, formatLitres, formatStorefrontDate } from "@/lib/format";
import { methodName } from "../orders/detail/payment-method-names";
import { orderLitres, orderMoney } from "../orders/list/order-presentation";
import { canOpenAdminHref, type AdminModuleAccess } from "../shared/admin-links";
import { fetchAdminQuery, isAbortError, type AdminQueryFailure } from "../shared/admin-query-result";
import { fetchAdminFile, supportIdOf } from "../shared/admin-response";
import { getAdminQuery } from "../shared/query-cache";
import { AdminButton, AdminButtonLink, AdminProductName, AdminSegmented } from "../ui/admin-controls";
import { AdminHeaderActions } from "../ui/admin-header-actions";
import { AdminListState, useCurrentInView, usePhone } from "../ui/admin-list";
import { AdminCopySupportId, AdminNote, showAdminToast } from "../ui/admin-messages";
import { HANDOVERS, PeriodDialog, withChosen } from "./period-dialog";
import { fillTimeline, groupingOf, lastDays, latestSeason, periodName, reportOrdersHref, type ReportData, type ReportOptions, type TimelineEntry } from "./report-model";
import { Card, Figures, Legend, LitresChart, OpeningsChart, ReportTable, type TablePages } from "./report-parts";
import { parseReportsUrlState, serializeReportsUrlState, type ReportGrouping, type ReportKey, type ReportsUrlState } from "./url-state";
import "./reports.css";

const TABS: Array<{ value: ReportKey; label: string }> = [{ value: "sales", label: "Sales" }, { value: "capacity", label: "Capacity" }, { value: "payments", label: "Payments" }, { value: "customers", label: "Customers" }, { value: "visits", label: "Visits" }];
const COUNT_VISITS = "/admin/settings?section=storefront";
const NO_OPTIONS: ReportOptions = { products: [], seasons: [], sources: [] };

/** Each choice is a step for Back and Forward and starts at the first page. Another page is not a step. */
function updateReportUrl(patch: Partial<ReportsUrlState>) {
  const current = parseReportsUrlState(new URLSearchParams(window.location.search), lastDays(7));
  const paging = Object.keys(patch).every((key) => key === "page" || key === "pageSize");
  const page = (paging && patch.page) || 1;
  const url = `${window.location.pathname}?${serializeReportsUrlState({ ...current, ...patch, page })}`;
  // Pass null, not window.history.state: with its own state Next would skip updating useSearchParams.
  if (paging) window.history.replaceState(null, "", url); else window.history.pushState(null, "", url);
}

const count = (number: number, one: string, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;
/** What the report lists; none means that there is nothing to show or export. */
function contents(report: ReportKey, data: ReportData): { amount: number; text: string } {
  const amount = report === "sales" ? data.sales?.fulfilledOrders ?? 0 : report === "capacity" ? data.capacity?.rows.length ?? 0 : report === "payments" ? data.payments?.events.length ?? 0 : report === "visits" ? data.visits?.openings ?? 0 : data.customers?.groups.length ?? 0;
  return { amount, text: report === "sales" ? count(amount, "order") : report === "capacity" ? count(amount, "row") : report === "payments" ? count(amount, "payment or refund", "payments and refunds") : report === "visits" ? count(amount, "page opening") : count(amount, "row") };
}

/** Links to other modules show only to people who can open them (#604 C4). */
export function ReportsWorkspace({ permissions, moduleAccess = {} }: { permissions: Record<ReportKey, boolean>; moduleAccess?: AdminModuleAccess }) {
  const phone = usePhone();
  const tabs = TABS.filter(({ value }) => permissions[value]);
  const state = parseReportsUrlState(useSearchParams(), lastDays(7));
  const { sharedSeasonId, from, to, productId, method, source } = state;
  const report = tabs.find(({ value }) => value === state.report)?.value ?? tabs[0]?.value;
  const groupBy = groupingOf(state);
  const [options, setOptions] = useState<ReportOptions>(NO_OPTIONS);
  const [optionsFailed, setOptionsFailed] = useState(false);
  const [answer, setAnswer] = useState<{ address: string; data?: ReportData; failure?: AdminQueryFailure } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [choosing, setChoosing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState<{ address: string; supportId?: string } | null>(null);

  const backwards = !sharedSeasonId && from > to;
  const params = new URLSearchParams(sharedSeasonId ? { sharedSeasonId, groupBy } : { from, to, groupBy });
  // The totals of visits have nothing else to choose by.
  const filters = report === "visits" ? {} : { productId, method, source };
  for (const [name, value] of Object.entries(filters)) if (value) params.set(name, value);
  const query = params.toString();
  const address = `/api/admin/reports/${report}?${query}`;

  useEffect(() => {
    // Report filters have their own endpoint, so report readers need no catalog access.
    void getAdminQuery<ReportOptions>("/api/admin/reports/filters", "admin-report-filters", "The filters did not load").then((result) => {
      if (result.ok) setOptions(result.data); else setOptionsFailed(true);
    });
  }, []);

  useEffect(() => {
    if (!report || backwards) return;
    const request = new AbortController();
    fetchAdminQuery<ReportData>({ path: address, scope: "admin-report", fallbackMessage: "The report did not load", signal: request.signal, readData: (data) => (data ?? null) as ReportData | null })
      .then((result) => { if (!request.signal.aborted) setAnswer(result.ok ? { address, data: result.data } : { address, failure: result }); })
      .catch((error) => { if (!request.signal.aborted && !isAbortError(error)) setAnswer({ address, failure: { ok: false, status: 0, message: "" } }); });
    return () => request.abort();
  }, [address, attempt, backwards, report]);

  const tabsRef = useCurrentInView<HTMLDivElement>(`${report} ${phone}`);

  if (!report) return <main><AdminListState icon={<Lock aria-hidden="true" />} title="You cannot open Reports" text="Ask an admin if you need a report." /></main>;

  const { data, failure } = answer?.address === address && !backwards ? answer : {};
  const season = options.seasons.find(({ id }) => id === sharedSeasonId);
  const seasonName = season?.nameEn ?? data?.meta.season?.nameEn ?? "Chosen season";
  const period = sharedSeasonId ? seasonName : periodName(from, to);
  const berryName = options.products.find(({ id }) => id === productId)?.nameEn ?? "Chosen berry";
  const byOrders = report !== "capacity" && report !== "visits";
  const filtered = Boolean(productId || (byOrders && (method || source)));
  const held = data && contents(report, data);
  const when = sharedSeasonId ? `in ${seasonName}` : from === to ? `on ${periodName(from, to, "long")}` : `from ${periodName(from, to, "long").replace(" – ", " to ")}`;

  async function exportCsv() {
    if (exporting || !data || !held) return;
    setExporting(true);
    setExportFailed(null);
    try {
      const { file } = await fetchAdminFile(`${address}&format=csv`);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = `metsanilo-${report}-${data.meta.season ? "season-" : ""}${data.meta.from}-${data.meta.to}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      showAdminToast(`${TABS.find(({ value }) => value === report)!.label} ${sharedSeasonId ? seasonName : periodName(from, to, "long")} downloaded, ${held.text}`);
    } catch (error) {
      setExportFailed({ address, supportId: supportIdOf(error) });
    } finally {
      setExporting(false);
    }
  }

  const tryAgain = () => { setAnswer(null); setAttempt((current) => current + 1); };
  function body() {
    if (backwards) return <AdminListState icon={<CalendarX2 aria-hidden="true" />} title="The last day is before the first" text={`This link asks for ${periodName(from, from)} to ${periodName(to, to)}.`}><AdminButton kind="main" onClick={() => setChoosing(true)}>Choose the period</AdminButton></AdminListState>;
    if (failure?.status === 404 && sharedSeasonId) return <AdminListState icon={<CalendarX2 aria-hidden="true" />} title="This season does not exist" text="It may have been deleted. Choose another season or two days."><AdminButton kind="main" onClick={() => setChoosing(true)}>Choose the period</AdminButton></AdminListState>;
    if (failure) return <ReportFailure failure={failure} onRetry={tryAgain} />;
    if (!data) return <Loading />;
    if (report === "visits" && data.visits && !held?.amount) return <NoVisits visits={data.visits} period={when} moduleAccess={moduleAccess} />;
    if (report !== "visits" && !held?.amount) return <Nothing report={report} state={state} filtered={filtered} period={when} seasons={options.seasons} />;
    return <Report report={report} data={data} query={query} groupBy={groupBy} options={options} phone={phone} pages={{ page: state.page, pageSize: state.pageSize, onChange: updateReportUrl }} moduleAccess={moduleAccess} />;
  }

  return (
    <main className="ui-report">
      <AdminHeaderActions><AdminButton className="ui-header-new" icon={<Download aria-hidden="true" />} disabled={!held?.amount} aria-busy={exporting || undefined} onClick={() => void exportCsv()}><span>Export CSV</span></AdminButton></AdminHeaderActions>
      <div className="ui-report-tools">
        {phone
          ? <div ref={tabsRef} className="ui-report-tabs" role="group" aria-label="Reports">{tabs.map(({ value, label }) => <button key={value} type="button" aria-current={value === report || undefined} onClick={() => updateReportUrl({ report: value })}>{label}</button>)}</div>
          : <AdminSegmented label="Reports" value={report} options={tabs} onChange={(value) => updateReportUrl({ report: value })} />}
        {phone
          ? <button type="button" className="ui-report-all-filters" aria-haspopup="dialog" onClick={() => setChoosing(true)}><CalendarDays aria-hidden="true" /><span>{(report === "visits" ? [period] : [period, productId ? berryName : "all berries", ...(byOrders ? [method && HANDOVERS.find(({ value }) => value === method)?.label.toLowerCase(), source && (options.sources.find(({ key }) => key === source)?.label ?? source)] : [])]).filter(Boolean).join(", ")}</span><ChevronDown aria-hidden="true" /></button>
          : <div className="ui-report-filters" role="group" aria-label="Filters">
            <button type="button" className="ui-list-filter" data-used="" aria-haspopup="dialog" aria-label={`Period: ${period}`} onClick={() => setChoosing(true)}>{period}</button>
            {report !== "visits" && <Filter label="Berry" all="All berries" value={productId} options={withChosen(options.products.map(({ id, nameEn }) => ({ value: id, label: nameEn })), productId, berryName)} onChange={(value) => updateReportUrl({ productId: value })} />}
            {byOrders && <Filter label="Handover" all="Pickup and delivery" value={method} options={HANDOVERS} onChange={(value) => updateReportUrl({ method: value })} />}
            {byOrders && <Filter label="Came through" all="All sources" value={source} options={withChosen(options.sources.map(({ key, label }) => ({ value: key, label })), source, source)} onChange={(value) => updateReportUrl({ source: value })} />}
          </div>}
      </div>
      {optionsFailed && <AdminNote kind="blocking-error" title="The filters did not load." text="You cannot choose a season, berry or source now. Reload the page to try again." />}
      {exportFailed?.address === address && <AdminNote kind="partial-failure" supportId={exportFailed.supportId} title="The file was not downloaded." text="Check your connection and try again." onClose={() => setExportFailed(null)} />}
      {body()}
      {choosing && <PeriodDialog state={state} options={options} bars={report === "sales" || report === "visits"} filters={phone && report !== "visits" ? { orders: byOrders } : undefined} onClose={() => setChoosing(false)} onApply={(patch) => { setChoosing(false); updateReportUrl(patch); }} />}
    </main>
  );
}

function Filter({ label, all, value, options, onChange }: { label: string; all: string; value: string; options: Array<{ value: string; label: string }>; onChange: (value: string) => void }) {
  return <select className="ui-list-filter" aria-label={label} data-used={value ? "" : undefined} value={value} onChange={(event) => onChange(event.target.value)}>
    <option value="">{all}</option>
    {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select>;
}

function Loading() {
  return <div className="ui-report-first" role="status">
    <span className="sr-only">Loading the report</span>
    <ul className="ui-report-figures" aria-hidden="true">{[1, 2, 3, 4].map((figure) => <li key={figure}><div><i className="ui-list-shape" style={{ width: "34%" }} /><i className="ui-list-shape" style={{ width: "45%", height: 24, marginTop: 12 }} /></div></li>)}</ul>
    <div className="ui-report-columns" aria-hidden="true">
      <div className="ui-report-card"><i className="ui-list-shape" style={{ width: 180 }} /><div className="ui-report-shapes">{[45, 75, 18, 3, 38, 69, 26].map((height) => <i key={height} style={{ height: `${height}%` }} />)}</div></div>
      <div className="ui-report-card ui-report-lines">{[1, 2, 3, 4, 5].map((line) => <i key={line} className="ui-list-shape" />)}</div>
    </div>
  </div>;
}

function ReportFailure({ failure, onRetry }: { failure: AdminQueryFailure; onRetry: () => void }) {
  return <AdminListState icon={<CircleAlert aria-hidden="true" />} tone="blocked" title="The report did not load" text={failure.status === 0 ? "Your numbers are safe. Check your connection and try again." : "Your numbers are safe. Try again, or send the support ID if it keeps happening."}>
    {failure.correlationId && <AdminCopySupportId id={failure.correlationId} />}
    <AdminButton kind="main" onClick={onRetry}>Try again</AdminButton>
  </AdminListState>;
}

const NOTHING: Record<Exclude<ReportKey, "visits">, { title: string; what: string }> = {
  sales: { title: "No berries were handed over", what: "sales" },
  capacity: { title: "No litres were planned", what: "planned days" },
  payments: { title: "No money was recorded", what: "payments or refunds" },
  customers: { title: "No berries were handed over", what: "customers" },
};
/** Why there is nothing, and the way to something. */
function Nothing({ report, state, filtered, period, seasons }: { report: Exclude<ReportKey, "visits">; state: ReportsUrlState; filtered: boolean; period: string; seasons: ReportOptions["seasons"] }) {
  const { title, what } = NOTHING[report];
  const season = latestSeason(seasons);
  if (filtered) return <AdminListState icon={<Inbox aria-hidden="true" />} title={title} text={`There are no ${what} ${period} that match the filters.`}><AdminButton kind="main" onClick={() => updateReportUrl({ productId: "", method: "", source: "" })}>Clear filters</AdminButton></AdminListState>;
  const other = season && season.id !== state.sharedSeasonId ? season : null;
  return <AdminListState icon={<Inbox aria-hidden="true" />} title={title} text={`There are no ${what} ${period}.${other ? ` ${other.nameEn} started on ${formatStorefrontDate(other.startDate, "en", { day: "numeric", month: "long" })}.` : ""}`}>
    {other && <AdminButton kind="main" onClick={() => updateReportUrl({ sharedSeasonId: other.id, groupBy: "" })}>Show this season</AdminButton>}
  </AdminListState>;
}

/** Nobody opened the shop, or nobody counted. */
function NoVisits({ visits: { counting, firstDay, lastDay }, period, moduleAccess }: { visits: NonNullable<ReportData["visits"]>; period: string; moduleAccess: AdminModuleAccess }) {
  const day = (date: string) => periodName(date, date, "long");
  if (counting) return <AdminListState icon={<Inbox aria-hidden="true" />} title="No page openings" text={`No page openings were counted ${period}.${firstDay ? ` The first ones were counted on ${day(firstDay)}.` : ""}`} />;
  const settings = canOpenAdminHref(COUNT_VISITS, moduleAccess);
  return <AdminListState icon={<EyeOff aria-hidden="true" />} title="Visits are not counted" text={`${firstDay && lastDay ? `They were counted from ${day(firstDay)} to ${day(lastDay)}. ` : ""}${settings ? "Turn on Count visits in Settings. Only later openings are counted." : "An admin can turn on Count visits in Settings."}`}>
    {settings && <AdminButtonLink kind="main" href={COUNT_VISITS}>Open Settings</AdminButtonLink>}
  </AdminListState>;
}

const signed = (change: number) => change > 0 ? `+${change}` : String(change).replace("-", "−");

function Report({ report, data, query, groupBy, options, phone, pages, moduleAccess }: { report: ReportKey; data: ReportData; query: string; groupBy: ReportGrouping; options: ReportOptions; phone: boolean; pages: TablePages; moduleAccess: AdminModuleAccess }) {
  const { meta, comparison, sales, capacity, payments, customers, visits } = data;
  const before = comparison && periodName(comparison.from, comparison.to);
  const against = (difference: number, unit: string) => difference === 0 ? `Same as ${before}` : `${signed(difference)}${unit} from ${before}`;
  const change = (now: number, then: number | undefined) => then ? against(Math.round((now - then) / Math.abs(then) * 100), "%") : undefined;
  const link = (href: string) => canOpenAdminHref(href, moduleAccess) ? href : undefined;
  const color = (id: string) => options.products.find((product) => product.id === id)?.color ?? null;
  const which = meta.season ? "orders of this season" : "orders with their pickup or delivery day in this period";

  if (report === "sales" && sales) {
    const berries = [...sales.productMix].sort((a, b) => b.litres - a.litres).map((item) => ({ ...item, id: item.productId, color: color(item.productId), nameEn: options.products.find(({ id }) => id === item.productId)?.nameEn ?? item.label }));
    const share = (ml: number) => `${Math.round(ml / (sales.fulfilledLitresMl || 1) * 100)} %`;
    return <>
      <div className="ui-report-first">
        <Figures items={[
          { label: "Sales", value: orderMoney(sales.fulfilledSalesCents), change: change(sales.fulfilledSalesCents, comparison?.fulfilledSalesCents) },
          { label: phone ? "Handed over" : "Litres handed over", value: orderLitres(sales.fulfilledLitresMl), change: change(sales.fulfilledLitresMl, comparison?.fulfilledLitresMl) },
          { label: "Orders", value: String(sales.fulfilledOrders), change: change(sales.fulfilledOrders, comparison?.fulfilledOrders), href: link(reportOrdersHref(query)) },
          { label: "Average order", value: orderMoney(sales.averageOrderValueCents), help: `Sales divided by orders. This report counts ${which} that were handed over. Refunds are taken off the sales.` },
        ]} />
        <div className="ui-report-columns">
          <Card title={`Litres handed over each ${groupBy}`} legend={!phone && <Legend berries={berries} />}><LitresChart entries={fillTimeline<TimelineEntry>(sales.timeline, { litres: 0, byProduct: [] }, meta, groupBy)} groupBy={groupBy} berries={berries} phone={phone} /></Card>
          <Card title="By berry" className="ui-report-list"><ReportTable plain caption="Litres and sales by berry" rows={berries} rowId={({ id }) => id} columns={[
            { label: "Berry", total: "Total", cell: (berry) => <AdminProductName color={berry.color}>{berry.nameEn}</AdminProductName> },
            { label: "Litres", align: "right", width: "21%", total: formatLitres(sales.fulfilledLitresMl, "fi"), cell: ({ litres }) => phone ? orderLitres(litres) : formatLitres(litres, "fi") },
            { label: "Share", align: "right", width: "18%", wide: true, total: "100 %", cell: ({ litres }) => share(litres) },
            { label: "Sales", align: "right", width: phone ? "29%" : "26%", total: orderMoney(sales.fulfilledSalesCents), cell: ({ salesCents }) => orderMoney(salesCents) },
          ]} /></Card>
        </div>
      </div>
      <div className="ui-report-halves">
        <Card title="Pickup and delivery" className="ui-report-list"><Split caption="Orders and litres by handover" first="Handover" rows={sales.methodMix.map(({ method, ...row }) => ({ ...row, name: HANDOVERS.find(({ value }) => value === method)?.label ?? method }))} /></Card>
        <Card title="Where orders came from" className="ui-report-list"><Split caption="Orders and litres by source" first="Came through" rows={[...sales.sourceMix].sort((a, b) => b.orders - a.orders).map(({ source, ...row }) => ({ ...row, name: options.sources.find(({ key }) => key === source)?.label ?? source }))} /></Card>
      </div>
    </>;
  }

  if (report === "capacity" && capacity) {
    const points = comparison?.capacityUtilizationPercent === undefined ? undefined : capacity.utilizationPercent - comparison.capacityUtilizationPercent;
    return <div className="ui-report-first">
      <Figures items={[
        { label: "Planned", value: orderLitres(capacity.configuredMl), href: link("/admin/availability") },
        { label: "Reserved", value: orderLitres(capacity.reservedMl) },
        { label: "Left", value: orderLitres(capacity.remainingMl), help: "From today on, the litres customers can still order. Before today, the litres that were not sold." },
        { label: "Share reserved", value: `${capacity.utilizationPercent} %`, change: points === undefined ? undefined : against(points, Math.abs(points) === 1 ? " point" : " points") },
      ]} />
      <Card title="Each day and berry" note={count(capacity.rows.length, "row")} className="ui-report-list ui-report-rest"><ReportTable caption="Litres planned, reserved and left" rows={capacity.rows} pages={pages} rowId={({ date, productId }) => `${date} ${productId}`} columns={[
        { label: "Day", width: "14%", wide: true, cell: ({ date }) => periodName(date, date) },
        { label: "Berry", cell: ({ date, productId, productName }) => <><AdminProductName color={color(productId)}>{productName}</AdminProductName>{phone && <small>{periodName(date, date)}</small>}</> },
        { label: "Planned", align: "right", width: phone ? "20%" : "12%", cell: ({ configuredMl }) => orderLitres(configuredMl) },
        { label: "Reserved", align: "right", width: phone ? "22%" : "12%", cell: ({ reservedMl }) => orderLitres(reservedMl) },
        { label: "Share reserved", width: "20%", wide: true, cell: ({ configuredMl, reservedMl }) => <span className="ui-report-share" aria-hidden="true"><i style={{ width: `${configuredMl ? Math.min(100, reservedMl / configuredMl * 100) : 0}%` }} /></span> },
        { label: "Left", align: "right", width: phone ? "18%" : "14%", cell: ({ remainingMl, manualSoldOut }) => <>{orderLitres(remainingMl)}{manualSoldOut && <small>Closed</small>}</> },
      ]} /></Card>
    </div>;
  }

  if (report === "payments" && payments) return <div className="ui-report-first">
    <Figures items={[
      { label: "Payments", value: orderMoney(payments.recordedPaymentsCents) },
      { label: "Refunds", value: orderMoney(payments.refundsCents) },
      { label: phone ? "After refunds" : "Payments less refunds", value: orderMoney(payments.netCashCents), help: meta.season ? "This report counts all payments and refunds of this season's orders, whatever day they were made." : "This report counts money on the day it was paid or returned, whatever day the order is for." },
      { label: "Number of refunds", value: String(payments.refundCount) },
    ]} />
    <Card title="By payment method" className="ui-report-list"><ReportTable caption="Payments and refunds by payment method" rows={payments.byMethod} rowId={({ method }) => method} columns={[
      { label: "Paid with", cell: ({ method }) => methodName(method) },
      { label: "Payments", align: "right", width: phone ? "24%" : "20%", cell: ({ paymentsCents }) => orderMoney(paymentsCents) },
      { label: "Refunds", align: "right", width: phone ? "24%" : "20%", cell: ({ refundsCents }) => orderMoney(refundsCents ? -refundsCents : 0) },
      { label: "Left", align: "right", width: phone ? "24%" : "20%", cell: ({ paymentsCents, refundsCents }) => orderMoney(paymentsCents - refundsCents) },
    ]} /></Card>
    <Card title="Each payment and refund" note={count(payments.events.length, "row")} className="ui-report-list ui-report-rest"><ReportTable caption="Payments and refunds, newest first" rows={payments.events} pages={pages} rowId={({ id }) => id} columns={[
      { label: "Recorded", width: phone ? "30%" : "18%", cell: ({ recordedAt }) => formatDateInTimezone(recordedAt, meta.timezone) },
      { label: "Order", cell: ({ orderId, orderReference, kind, method }) => <>{link("/admin/orders") ? <Link href={`/admin/orders/${orderId}`}>{orderReference}</Link> : orderReference}{phone && <small>{kind === "REFUND" ? "Refund" : "Payment"}, {methodName(method)}</small>}</> },
      { label: "Kind", width: "16%", wide: true, cell: ({ kind }) => kind === "REFUND" ? "Refund" : "Payment" },
      { label: "Paid with", width: "18%", wide: true, cell: ({ method }) => methodName(method) },
      { label: "Amount", align: "right", width: phone ? "30%" : "16%", cell: ({ kind, amountCents }) => orderMoney(kind === "REFUND" ? -amountCents : amountCents) },
    ]} /></Card>
  </div>;

  if (report === "customers" && customers) return <div className="ui-report-first">
    <Figures items={[
      { label: "Customers", value: String(customers.fulfilledCustomers), href: link("/admin/customers") },
      { label: "Came back", value: String(customers.repeatCustomers), help: `Customers with more than one order. This report counts ${which} that were handed over.` },
      { label: "Share that came back", value: `${customers.repeatRatePercent} %` },
      { label: phone ? "Without customer" : "Orders without a customer", value: String(customers.unlinkedOrders) },
    ]} />
    <Card title="Each customer" note={count(customers.groups.length, "row")} className="ui-report-list ui-report-rest"><ReportTable caption="Orders, litres and sales by customer" rows={customers.groups} pages={pages} rowId={({ key }) => key} columns={[
      // The server sends names only to a person who may see customers.
      { label: "Customer", cell: ({ key, name = `Customer ${key.slice(0, 8)}` }) => key === "unlinked" ? "Without a customer" : link("/admin/customers") ? <Link href={`/admin/customers/${key}`}>{name}</Link> : name },
      { label: "Orders", align: "right", width: phone ? "18%" : "16%", cell: ({ orders }) => orders },
      { label: "Litres", align: "right", width: phone ? "20%" : "16%", cell: ({ litres }) => formatLitres(litres, "fi") },
      { label: "Sales", align: "right", width: phone ? "26%" : "18%", cell: ({ salesCents }) => orderMoney(salesCents) },
    ]} /></Card>
  </div>;

  if (report === "visits" && visits) {
    const arrived = visits.bySource.reduce((sum, { openings }) => sum + openings, 0);
    const day = (date: string) => periodName(date, date, "long");
    return <>
      {!visits.counting && visits.lastDay && <AdminNote kind="warning" id="report-visits-off" title="Visits are not counted now." text={`The last ones were counted on ${day(visits.lastDay)}.`} action={link(COUNT_VISITS) && <AdminButtonLink size="small" href={COUNT_VISITS}>Open Settings</AdminButtonLink>} />}
      {visits.counting && !visits.whole && <AdminNote kind="information" id="report-visits-started" title="Not every day of this period was counted." text={`${visits.startedOn ? `Counting was last started on ${day(visits.startedOn)}. ` : ""}The period is not compared with another.`} />}
      <div className="ui-report-first">
        <Figures items={[
          { label: "Page openings", value: String(visits.openings), change: change(visits.openings, comparison?.openings) },
          { label: "Reservation page opened", value: String(visits.reservePageOpenings), change: change(visits.reservePageOpenings, comparison?.reservePageOpenings) },
          { label: "Web shop reservations", value: String(visits.reservations), change: change(visits.reservations, comparison?.reservations), help: "Reservations that customers made themselves in the web shop, also those that were cancelled later. Orders that staff added are not here." },
          { label: "Reservations per 100 openings", value: visits.reservationsPer100 === null ? "–" : String(visits.reservationsPer100), change: "Reservation page" },
        ]} />
        <div className="ui-report-columns">
          <Card title={`Page openings each ${groupBy}`}><OpeningsChart entries={fillTimeline(visits.timeline, { openings: 0 }, meta, groupBy)} groupBy={groupBy} phone={phone} /></Card>
          <Card title="By berry" className="ui-report-list"><ReportTable caption="Reservation page openings and reservations by berry" rows={[...visits.byBerry, ...(visits.withoutBerry ? [{ productId: "", name: "No berry in the link", openings: visits.withoutBerry, reservations: null }] : [])]} rowId={({ productId }) => productId} columns={[
            { label: "Berry", total: "Total", cell: ({ productId, name }) => productId ? <AdminProductName color={color(productId)}>{name}</AdminProductName> : name },
            { label: "Opened", align: "right", width: "24%", total: visits.reservePageOpenings, cell: ({ openings }) => openings },
            { label: "Reserved", align: "right", width: "26%", total: visits.reservations, cell: ({ reservations }) => reservations ?? "–" },
          ]} /></Card>
        </div>
      </div>
      <div className="ui-report-halves">
        <Card title="Where visits came from" className="ui-report-list"><ReportTable caption="Visits from outside the shop by source" rows={visits.bySource} rowId={({ source }) => source} columns={[
          { label: "Source", cell: ({ source }) => VISIT_SOURCE_NAMES[source] },
          { label: "Visits", align: "right", width: "24%", cell: ({ openings }) => openings },
          { label: "Share", align: "right", width: "24%", cell: ({ openings }) => `${Math.round(openings / (arrived || 1) * 100)} %` },
        ]} /></Card>
        <Card title="Pages" className="ui-report-list"><ReportTable caption="Openings by page" rows={visits.byPage} rowId={({ page }) => page} columns={[
          { label: "Page", cell: ({ page }) => VISIT_PAGE_NAMES[page] },
          { label: "Opened", align: "right", width: "24%", cell: ({ openings }) => openings },
        ]} /></Card>
      </div>
      <p className="ui-report-about">Page openings, not people. One person can be counted many times. Reservations are counted on the day they were made, so they differ from the Sales report, which uses the pickup day. The shop does not know from which source a reservation came.</p>
    </>;
  }
  return null;
}

function Split({ caption, first, rows }: { caption: string; first: string; rows: Array<{ name: string; orders: number; litres: number }> }) {
  return <ReportTable caption={caption} rows={rows} rowId={({ name }) => name} columns={[
    { label: first, cell: ({ name }) => name },
    { label: "Orders", align: "right", width: "24%", cell: ({ orders }) => orders },
    { label: "Litres", align: "right", width: "24%", cell: ({ litres }) => formatLitres(litres, "fi") },
  ]} />;
}
