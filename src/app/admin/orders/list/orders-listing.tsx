"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Archive, Download, FileQuestion, Printer, UserSearch } from "lucide-react";
import { getAdminOrderStatusFilterValues, UNASSIGNED_SEASON } from "@/domain/admin-order-status-filter";
import { STAYS_IN_SALES, staysInSales } from "@/domain/order-deletion";
import { holdsLitres, type ContactChannel, type OrderStatus } from "@/domain/order-transitions";
import type { PaymentMethod } from "@/domain/payment-methods";
import { formatStorefrontDate } from "@/lib/format";
import { permissionLabel } from "@/lib/permissions";
import { AdminConfirmDialog } from "../../presentation";
import { seasonOptionLabel, type SeasonOption } from "../../seasons/season-model";
import { formatAdminQueryError } from "../../shared/admin-query-result";
import { FALLBACK_ORDER_SOURCES, getAdminOrderSources } from "../../shared/reference-data-cache";
import { useAdminListAddress, useAdminListData, useOpenRecord } from "../../shared/use-admin-list";
import { AdminButton, AdminButtonLink, AdminIconButton } from "../../ui/admin-controls";
import { AdminHeaderActions } from "../../ui/admin-header-actions";
import { AdminList, AdminListPreview, AdminListState, usePhone, type AdminListFilter } from "../../ui/admin-list";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { AdminRowActionMenu, type ActionMenuItem } from "../../ui/admin-row-action-menu";
import { moveOrders } from "../actions/move-orders";
import { useOrderBulkActionController, type BatchFailure, type BulkActionNotice } from "../actions/use-order-bulk-action-controller";
import { ConfirmOrdersDialog, writeToCustomer } from "../detail/contact-customer";
import { DeleteOrderDialog } from "../detail/delete-order-dialog";
import type { OrderDetail } from "../detail/order-detail-query";
import { orderEditLabel } from "../detail/order-detail-capabilities";
import type { AdminOrder } from "../types/admin-order";
import { BatchPackingSlip } from "./batch-packing-slip";
import { CancelRequestMark } from "./cancel-request-mark";
import { CustomerMessageMark } from "./customer-message";
import { canTakePaymentAtHandover, HandoverPanel } from "./handover-panel";
import { loadDayOrders, OrderDayBoard } from "./order-day-board";
import { isHandover, nextStep, ORDER_STATUS_GROUPS, OrderBerries, orderDay, ordersLitres, orderMethod, OrderPayment, OrderStatusBadge, orderTotal, realOrders, stepLabel, STEPS, type ProductLabel, type Step } from "./order-presentation";
import { OrderPreview } from "./order-preview";
import { dayOfTabs, ORDER_TABS, ORDERS_ADDRESS, defaultPreset, ordersQuery, parseWorkspaceMode, resolveOrders, viewRules, type OrdersView } from "./orders-url-state";
import { TestOrderMark } from "./test-order-mark";
import { shopToday } from "../../shared/shop-location";
import "./orders.css";

type OrderPage = { items: AdminOrder[]; total: number; hasNextPage?: boolean };
type Counts = Partial<Record<OrdersView, number>>;
type FilterName = "day" | "from" | "to" | "productId" | "method" | "attention" | "status" | "source" | "sharedSeasonId" | "entry" | "archive";

const TAB_LABELS: Partial<Record<OrdersView, string>> = { TODAY: "Today", NEEDS_CONFIRMATION: "To confirm", IN_PROGRESS: "In progress", READY: "Ready", UNPAID: "Unpaid", ALL: "All orders" };
const DAY_OPTIONS = [["TODAY", "Today"], ["TOMORROW", "Tomorrow"], ["YESTERDAY", "Yesterday"], ["THIS_WEEK", "This week"], ["LAST_WEEK", "Last week"], ["LAST_7_DAYS", "Last 7 days"], ["CUSTOM", "Choose dates"]].map(([value, label]) => ({ value, label }));
const EMPTY: Partial<Record<OrdersView, { title: string; text: string }>> = {
  TODAY: { title: "No orders for today", text: "Orders to hand over today come here." },
  NEEDS_CONFIRMATION: { title: "Every order is confirmed", text: "New orders come here first, whatever their day." },
  IN_PROGRESS: { title: "Nothing in progress", text: "Confirmed orders and orders being picked come here." },
  READY: { title: "Nothing waits for handover", text: "Orders come here when they are picked." },
  UNPAID: { title: "Everything is paid", text: "Orders with money to collect come here." },
};

export function OrdersListing({ createdOrder, products = [], paymentMethods = [], canExport, canTransition, canRecordPayment = false, canReadPayments = true, canUpdate = false, canDelete = false, canArchive = false }: {
  /** The order `?created=` names, when it is one of this shop's. */
  createdOrder?: { id: string; publicReference: string; fulfillmentDate: string };
  products?: ProductLabel[];
  /** The methods the shop has turned on, for somebody who can record payments. */
  paymentMethods?: PaymentMethod[];
  canExport: boolean;
  canTransition: boolean;
  canRecordPayment?: boolean;
  /** Payment status, the Unpaid view and payment sorting need payment access (#455). */
  canReadPayments?: boolean;
  canUpdate?: boolean;
  canDelete?: boolean;
  canArchive?: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const phone = usePhone();
  const mode = parseWorkspaceMode(params);
  const [address, change] = useAdminListAddress(ORDERS_ADDRESS);
  const shown = resolveOrders(address, canReadPayments);
  const query = ordersQuery(shown);
  const tabDay = dayOfTabs(shown);
  const countedDays = new URLSearchParams(Object.entries(tabDay.days).filter(([, day]) => day)).toString();
  const list = useAdminListData<OrderPage>(mode === "TABLE" ? `/api/admin/orders?${query}&page=${address.page}&pageSize=${address.pageSize}` : null, "orders-list", "Orders");
  const { latest: counts, reload: reloadCounts } = useAdminListData<Counts>(mode === "TABLE" ? `/api/admin/orders/counts${countedDays && `?${countedDays}`}` : null, "orders-counts", "The counts");
  const [seasons, setSeasons] = useState<SeasonOption[]>([]);
  const [sources, setSources] = useState(FALLBACK_ORDER_SOURCES);

  const rows = list.data?.items ?? null;
  const row = rows?.find(({ id }) => id === address.open);
  // A link can name an order on another page, and a step can move the open order out of the view.
  const detail = useAdminListData<OrderDetail>(address.open && rows && !row ? `/api/admin/orders/${encodeURIComponent(address.open)}` : null, "orders-detail", "The order");
  const detailOrder = useMemo(() => detail.data && orderFromDetail(detail.data), [detail.data]);
  const open = useOpenRecord(row ?? detailOrder, address.open, detail.failure !== null);

  /** The order whose payment and handover are one step. It is loaded by itself when it is not among the rows, so the panel never keeps an old version. */
  const [handingId, setHandingId] = useState("");
  const handingRow = rows?.find(({ id }) => id === handingId);
  const handingDetail = useAdminListData<OrderDetail>(handingId && rows && !handingRow ? `/api/admin/orders/${encodeURIComponent(handingId)}` : null, "orders-handover", "The order");
  const handingOrder = useMemo(() => handingDetail.data && orderFromDetail(handingDetail.data), [handingDetail.data]);
  const handing = useOpenRecord(handingRow ?? handingOrder ?? (open?.id === handingId ? open : null), handingId, false);

  const nothingFound = list.data?.total === 0 && address.q.trim() !== "";
  /** How many archived orders the same search and filters would add. Sorted by status, because then the server reads one row and not all of them. */
  const hidesArchived = mode === "TABLE" && shown.view === "ALL" && !shown.filters.archive;
  const { data: archivedPage, reload: reloadArchived } = useAdminListData<OrderPage>(hidesArchived ? `/api/admin/orders?${ordersQuery({ ...shown, filters: { ...shown.filters, archive: "ARCHIVED_ONLY" }, sort: "status" })}&page=1&pageSize=1` : null, "orders-archived", "Archived orders");
  const hidden = archivedPage?.total ?? 0;
  const searchesAll = shown.view === "ALL" && shown.preset === "ALL" && shown.filters.archive === "ALL";
  const elsewhere = useAdminListData<OrderPage>(nothingFound && !searchesAll ? `/api/admin/orders?${new URLSearchParams({ q: address.q.trim(), page: "1", pageSize: "1" })}` : null, "orders-elsewhere", "Orders").data?.total ?? 0;

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selected = rows?.filter(({ id }) => selectedIds.includes(id)) ?? [];
  const [checking, setChecking] = useState<{ step: Step; orders: AdminOrder[] } | null>(null);
  const [progress, setProgress] = useState<{ step: Step; current: number; total: number } | null>(null);
  const running = useRef(false);
  /** The open order's step, until the list shows its new version. */
  const [steppedVersion, setSteppedVersion] = useState("");
  const [stepError, setStepError] = useState("");
  const [result, setResult] = useState<{ title: string; text: string; orderId?: string } | null>(null);
  const [deleting, setDeleting] = useState<{ deletable: AdminOrder[]; skippedPaid: AdminOrder[] } | null>(null);
  const [deletingNow, setDeletingNow] = useState(false);
  const [deleteFailure, setDeleteFailure] = useState<BatchFailure | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [slip, setSlip] = useState<{ orders: AdminOrder[]; date: string } | null>(null);
  const [printing, setPrinting] = useState(false);

  // A selection belongs to the rows in view, not to another view or page.
  const listKey = `${query}&${address.page}&${address.pageSize}`;
  const [selectedFor, setSelectedFor] = useState(listKey);
  if (selectedFor !== listKey) { setSelectedFor(listKey); setSelectedIds([]); }

  const { reload: reloadList } = list;
  const { reload: reloadDetail } = detail;
  const { reload: reloadHanding } = handingDetail;
  useEffect(() => {
    const reload = () => { reloadList(); reloadDetail(); reloadHanding(); reloadArchived(); reloadCounts(); };
    window.addEventListener("metsanilo:orders-refreshed", reload);
    return () => window.removeEventListener("metsanilo:orders-refreshed", reload);
  }, [reloadArchived, reloadCounts, reloadDetail, reloadHanding, reloadList]);
  useEffect(() => {
    let current = true;
    void getAdminOrderSources().then((loaded) => { if (current && loaded) setSources(loaded.filter(({ key }) => key !== "HISTORICAL")); });
    void fetch("/api/admin/orders/filters", { cache: "no-store" }).then(async (response) => response.ok ? (await response.json()).data?.seasons : null).then((loaded) => { if (current && Array.isArray(loaded)) setSeasons(loaded); }, () => undefined);
    return () => { current = false; };
  }, []);
  // The address decides, because Back can restore this page with the order it was first opened with (#824).
  const createdId = params.get("created");
  useEffect(() => {
    if (createdId === null) return;
    if (createdOrder?.id === createdId) showAdminToast(`Order ${createdOrder.publicReference} for ${formatStorefrontDate(createdOrder.fulfillmentDate, "en")} was created.`, { href: `/admin/orders/${createdOrder.id}`, label: "Open order" });
    const next = new URLSearchParams(window.location.search);
    next.delete("created");
    window.history.replaceState(null, "", `${window.location.pathname}${next.size ? `?${next}` : ""}`);
  }, [createdId, createdOrder]);

  const { confirmDelete, archive } = useOrderBulkActionController({
    selected: selected.map(({ id }) => id), pendingDelete: deleting, onSelectedChange: setSelectedIds, onDeletePendingClear: () => setDeleting(null), onDeletingChange: setDeletingNow, onArchivingChange: setArchiving,
    onBatchResult: (outcome) => showBatchResult(outcome), onError: (failure) => { if (deleting) setDeleteFailure(failure); else setResult(failure); }, refresh: async () => {},
  });
  function showBatchResult({ summary, tone, outcomes }: BulkActionNotice) {
    if (tone === "success") { setResult(null); showAdminToast(summary); return; }
    const name = (id: string) => rows?.find((order) => order.id === id)?.publicReference ?? "An order";
    setResult({ title: `${summary}.`, text: outcomes.filter(({ status }) => status !== "succeeded" && status !== "already_done").map(({ id, reason }) => `${name(id)}: ${reason ?? "not changed"}`).join("; ") });
  }

  /** Runs one step on several orders, after the person has seen which. */
  async function runStep(step: Step, orders: AdminOrder[], contactChannel?: ContactChannel) {
    if (running.current) return;
    running.current = true;
    setChecking(null);
    setResult(null);
    const { moved, failures } = await moveOrders(orders, step, { contactChannel, onProgress: (current) => setProgress({ step, current, total: orders.length }) });
    running.current = false;
    setProgress(null);
    const failed = new Set(failures.map(({ order }) => order.id));
    setSelectedIds((ids) => ids.filter((id) => failed.has(id) || !orders.some((order) => order.id === id)));
    if (failures.length === 0) showAdminToast(moved === 1 ? `Order ${STEPS[step].past}` : `${moved} orders ${STEPS[step].past}`, moved === 1 ? writeToCustomer(orders[0], step) : undefined);
    else setResult({ title: `${moved} ${STEPS[step].past}, ${failures.length} not.`, text: `${failures.map(({ order, reason }) => `${order.publicReference}, ${order.customerName}: ${reason}`).join("; ")}.`, orderId: failures.length === 1 ? failures[0].order.id : undefined });
  }
  /** One order from its preview: the answer shows there. */
  async function stepOpenOrder(order: AdminOrder, step: Step, contactChannel?: ContactChannel) {
    const version = `${order.id}:${order.version}`;
    setSteppedVersion(version);
    setStepError("");
    const { failures } = await moveOrders([order], step, { contactChannel });
    if (failures.length) { setSteppedVersion(""); setStepError(`${failures[0].reason[0].toUpperCase()}${failures[0].reason.slice(1)}.`); }
    else {
      setSelectedIds((ids) => ids.filter((id) => id !== order.id));
      showAdminToast(`Order ${STEPS[step].past}`, writeToCustomer(order, step));
    }
  }
  /** Asks before the step. One unpaid order leaving the shop is offered with its payment instead (O7). */
  function ask(step: Step, orders: AdminOrder[]) {
    const leaves = step === "PICKED_UP" || step === "DELIVERED";
    if (leaves && orders.length === 1 && canTakePaymentAtHandover(orders[0], paymentMethods, canRecordPayment)) { setStepError(""); setHandingId(orders[0].id); }
    else setChecking({ step, orders });
  }
  function takeStep(order: AdminOrder, step: Step) {
    if (asksFirst(step)) ask(step, [order]);
    else void stepOpenOrder(order, step);
  }

  function setList(update: { view?: OrdersView; q?: string; filters?: Record<FilterName, string>; sort?: string; page?: number; pageSize?: number; open?: string }) {
    const { view: tab, filters, ...rest } = update;
    if (update.open !== undefined) setStepError("");
    if (tab) return change({ ...rest, view: tab, filters: { ...noFilters(), ...(tab !== "TODAY" && viewRules(tab).today && tabDay.filters) }, sort: "" });
    if (!filters) return change(rest);
    const { day, attention, ...plain } = filters;
    let view: OrdersView = shown.view;
    let preset = day || "ALL";
    if (attention) {
      if (attention !== view) preset = "ALL";
      view = attention as OrdersView;
    } else if (view === "TRIAGE" || view === "IDENTITY_REVIEW") view = "ALL";
    // Today is always today: another day belongs to all orders.
    if (view === "TODAY" && preset !== "TODAY") view = "ALL";
    const today = shopToday();
    const days = preset === "CUSTOM" ? { from: plain.from || shown.days.from || today, to: plain.to || shown.days.to || today } : { from: "", to: "" };
    change({ ...rest, view, filters: { ...plain, ...days, preset: preset === defaultPreset(view) ? "" : preset } });
  }

  const rules = viewRules(shown.view);
  const { filters: used } = shown;
  const inMore = (filter: AdminListFilter<FilterName>) => ({ ...filter, more: true });
  const filters: Array<AdminListFilter<FilterName>> = [
    { name: "day", label: "Day", all: "Any day", value: shown.preset === "ALL" ? "" : shown.preset, initial: rules.today ? "TODAY" : "", options: DAY_OPTIONS },
    ...(shown.preset === "CUSTOM" ? [{ name: "from" as const, label: "From", value: used.from, initial: used.from }, { name: "to" as const, label: "To", value: used.to, initial: used.to }] : []),
    { name: "productId", label: "Berry", value: used.productId, options: withChosen(products.map(({ id, nameEn }) => ({ value: id, label: nameEn })), used.productId, "Chosen berry") },
    { name: "method", label: "Pickup or delivery", value: used.method, options: [{ value: "PICKUP", label: "Pickup" }, { value: "DELIVERY", label: "Delivery" }] },
    // Older links name a group, such as FULFILLED: its statuses are ticked.
    ...(rules.status ? [] : [{ name: "status" as const, label: "Status", value: used.status && getAdminOrderStatusFilterValues(used.status).join(","), groups: ORDER_STATUS_GROUPS }]),
    ...(shown.view === "ALL" ? [{ name: "archive" as const, label: "Archived orders", all: phone ? "Hidden" : "Archived: hidden", value: used.archive, options: [{ value: "ALL", label: phone ? "Shown too" : "Archived: shown too" }, { value: "ARCHIVED_ONLY", label: "Only archived" }] }] : []),
    inMore({ name: "attention", label: "Needs a person", value: shown.view === "TRIAGE" || shown.view === "IDENTITY_REVIEW" ? shown.view : "", options: [{ value: "TRIAGE", label: "Needs attention" }, { value: "IDENTITY_REVIEW", label: "Customer to choose" }] }),
    inMore({ name: "source", label: "Came through", value: used.source, options: withChosen(sources.map(({ key, labelEn }) => ({ value: key, label: labelEn })), used.source, used.source) }),
    inMore({ name: "sharedSeasonId", label: "Season", value: used.sharedSeasonId, options: withChosen([{ value: UNASSIGNED_SEASON, label: "No season" }, ...seasons.map((season) => ({ value: season.id, label: seasonOptionLabel(season) }))], used.sharedSeasonId, "Chosen season") }),
    inMore({ name: "entry", label: "Entered as", value: used.entry, options: [{ value: "LIVE_ONLY", label: "Live orders" }, { value: "HISTORICAL_ONLY", label: "Past orders added later" }] }),
    ...(shown.view === "ALL" ? [] : [inMore({ name: "archive", label: "Archived orders", all: "Hidden", value: used.archive, options: [{ value: "ALL", label: "Shown too" }, { value: "ARCHIVED_ONLY", label: "Only archived" }] })]),
  ];

  async function printDay() {
    // Not `disabled`: that drops the focus, which the slip gives back when it closes.
    if (printing) return;
    const day = (mode === "TABLE" && shown.oneDay) || shopToday();
    setPrinting(true);
    try { setSlip({ orders: await loadDayOrders(day), date: day }); }
    catch { setResult({ title: "The packing slip did not open.", text: "The orders did not load. Check your connection and try again." }); }
    finally { setPrinting(false); }
  }
  function printSelected() {
    const days = new Set(selected.map(({ fulfillmentDate }) => fulfillmentDate));
    setSlip({ orders: selected, date: days.size === 1 ? selected[0].fulfillmentDate : "" });
  }

  const steps = selected.map((order) => nextStep(order));
  const first = steps[0];
  const sharedStep = first && "step" in first && steps.every((next) => next && "step" in next && next.step === first.step) ? first.step : null;
  // When none of them can move, choosing others does not help: say what they wait for.
  const waits = steps.flatMap((next) => next && "blocked" in next ? [next.blocked] : []);
  const noSharedStep = waits.length > 0 && waits.length === steps.length ? [...new Set(waits)].join(" ") : "Select orders with the same next step to move them together.";
  const archivedOnly = selected.length > 0 && selected.every(({ archived }) => archived);
  const moreForSelected: ActionMenuItem[] = [
    ...(canArchive ? [{ id: "archive", label: archivedOnly ? "Take out of archive" : "Archive", disabled: archiving, onClick: () => void archive(archivedOnly ? "unarchive" : "archive") }] : []),
    ...(canExport ? [{ id: "export", label: "Export as CSV", onClick: () => { window.open(`/api/admin/orders/export?ids=${encodeURIComponent(selected.map(({ id }) => id).join(","))}`, "_blank"); } }] : []),
  ];

  function rowMenu(order: AdminOrder): ActionMenuItem[] {
    const next = canTransition ? nextStep(order) : null;
    return [
      ...(next && "step" in next ? [{ id: "step", label: STEPS[next.step].one, onClick: () => asksFirst(next.step) ? ask(next.step, [order]) : void runStep(next.step, [order]) }] : []),
      { id: "open", label: "Open order", onClick: () => router.push(`/admin/orders/${order.id}`) },
      ...(canUpdate ? [{ id: "edit", label: orderEditLabel(order.status), onClick: () => router.push(`/admin/orders/${order.id}/edit`) }] : []),
      { id: "copy", label: "Copy order number", onClick: () => void navigator.clipboard.writeText(order.publicReference).then(() => showAdminToast(`${order.publicReference} copied`), () => undefined) },
      ...(canDelete ? [{ id: "delete", label: "Delete for good", danger: true, onClick: () => { const stays = staysInSales(order); setDeleteFailure(null); setDeleting({ deletable: stays ? [] : [order], skippedPaid: stays ? [order] : [] }); } }] : []),
    ];
  }

  const dayInRows = !shown.oneDay;
  const printLabel = shown.oneDay ? "Print packing slip" : "Print today's slips";
  const total = list.data?.total ?? 0;
  const narrowed = address.q.trim() !== "" || filters.some(({ name, value, initial = "" }) => name !== "archive" && value !== initial);
  const archivedOrders = `${hidden} archived ${hidden === 1 ? "order" : "orders"}`;
  // When the search finds nothing, the empty list offers them itself.
  const archivedNote = hidden > 0 && list.data && !(nothingFound && elsewhere > 0) && <p className="ui-orders-hidden" role="status"><Archive aria-hidden="true" /><span>{archivedOrders} {narrowed ? `${total > 0 ? "also " : ""}${hidden === 1 ? "matches" : "match"}` : `${hidden === 1 ? "is" : "are"} hidden`}.</span><button type="button" onClick={() => change({ filters: { ...shown.filters, archive: "ALL" } })}>Show {hidden === 1 ? "it" : "them"}</button></p>;
  const check = checking && describe(checking.orders);
  const missing = detail.failure?.code === "NOT_FOUND";
  const empty = EMPTY[shown.view] ?? { title: shown.view === "TRIAGE" ? "Nothing needs attention" : "No orders", text: shown.view === "TRIAGE" ? "Orders with a problem come here." : "Orders from the shop and from staff come here." };
  return (
    <main className="contents">
      {mode === "KANBAN" && <AdminHeaderActions>{phone ? <AdminIconButton label="Print all slips" icon={<Printer aria-hidden="true" />} aria-disabled={printing || undefined} onClick={() => void printDay()} />
        : <span className="ui-orders-tools"><AdminButton icon={<Printer aria-hidden="true" />} aria-disabled={printing || undefined} onClick={() => void printDay()}>Print all slips</AdminButton></span>}</AdminHeaderActions>}
      {!phone && mode === "TABLE" && <AdminHeaderActions><span className="ui-orders-tools">
        <AdminIconButton label={printLabel} icon={<Printer aria-hidden="true" />} aria-disabled={printing || undefined} onClick={() => void printDay()} />
        {canExport && <a className="ui-button ui-button-second ui-button-medium ui-button-icon" href={`/api/admin/orders/export?${query}`} aria-label="Export these orders as CSV" title="Export these orders as CSV" download><Download aria-hidden="true" /></a>}
      </span></AdminHeaderActions>}
      {result && <div className="ui-orders-result"><AdminNote kind="partial-failure" title={result.title} text={result.text} action={result.orderId && <AdminButtonLink size="small" href={`/admin/orders/${result.orderId}`}>Open the order</AdminButtonLink>} onClose={() => setResult(null)} /></div>}

      {mode !== "TABLE" ? <OrderDayBoard key={mode} mode={mode} products={products} methods={paymentMethods} canTransition={canTransition} canRecordPayment={canRecordPayment} canUpdate={canUpdate} openId={address.open} onOpen={(id) => change({ open: id })} onAsk={(order, step) => setChecking({ step, orders: [order] })} onPrint={(orders) => setSlip({ orders, date: orders[0].fulfillmentDate })} />
      : <AdminList
        one="order"
        many="orders"
        views={ORDER_TABS.filter((id) => id !== "UNPAID" || canReadPayments).map((id) => ({ id, label: TAB_LABELS[id]!, count: counts?.[id] }))}
        view={shown.view === "TRIAGE" || shown.view === "IDENTITY_REVIEW" ? "ALL" : shown.view}
        search={{ label: phone ? "Name, phone or number" : "Reference, name or phone", value: address.q }}
        filters={filters}
        sort={shown.sort}
        rows={rows}
        total={total}
        page={address.page}
        pageSize={address.pageSize}
        failure={list.failure}
        onRetry={list.retry}
        onChange={setList}
        rowId={({ id }) => id}
        columns={[
          { id: "order", label: "Order", width: "132px", sort: "ref", cell: (order) => <strong>{order.publicReference}</strong> },
          { id: "customer", label: "Customer", width: "20%", sort: "customer", cell: (order) => <span className="ui-order-customer"><span className="ui-list-line">{order.customerName}</span>{order.status === "NEW" && order.pendingIdentityReview && <span className="ui-order-check" title="Choose who the customer is"><UserSearch aria-hidden="true" /><span className="sr-only">, choose who the customer is</span></span>}<TestOrderMark order={order} /><CustomerMessageMark order={order} /><CancelRequestMark order={order} small />{order.archived && <ArchivedMark />}</span> },
          { id: "berries", label: "Berries", width: "19%", wide: "tight", cell: (order) => <span className="ui-list-line"><OrderBerries order={order} products={products} /></span> },
          { id: "handover", label: "Handover", width: dayInRows ? "150px" : "12%", wide: true, sort: "fulfillment", cell: (order) => <span className="ui-list-line">{orderMethod(order)}{dayInRows && `, ${orderDay(order.fulfillmentDate)}`}</span> },
          { id: "status", label: "Status", width: "122px", sort: "stage", cell: (order) => <OrderStatusBadge status={order.status} /> },
          { id: "payment", label: canReadPayments ? "Payment" : "Total", width: "112px", sort: canReadPayments ? "payment" : undefined, cell: (order) => <OrderPayment order={order} /> },
          { id: "more", label: "", width: "50px", align: "right", cell: (order) => <AdminRowActionMenu compact="row" label={`More for ${order.publicReference}`} items={rowMenu(order)} /> },
        ]}
        phoneHref={({ id }) => `/admin/orders/${id}`}
        phoneRow={(order) => <>
          <span className="ui-order-phone-line"><span className="ui-order-customer"><strong>{order.customerName}</strong><TestOrderMark order={order} /><CustomerMessageMark order={order} phone /><CancelRequestMark order={order} />{order.archived && <ArchivedMark />}</span><OrderStatusBadge status={order.status} /></span>
          <span className="ui-order-phone-line"><span><OrderBerries order={order} products={products} />, {orderMethod(order).toLowerCase()}{dayInRows && ` ${orderDay(order.fulfillmentDate)}`}</span><span><OrderPayment order={order} /></span></span>
        </>}
        empty={{ ...empty, action: shown.view !== "ALL" && <AdminButton onClick={() => setList({ view: "ALL" })}>See all orders</AdminButton> }}
        impossible={shown.days.from && shown.days.to && shown.days.from > shown.days.to ? "From is after To. Choose an earlier From or a later To." : undefined}
        elsewhere={nothingFound && elsewhere > 0 ? { text: elsewhere === hidden ? `${archivedOrders} ${hidden === 1 ? "matches" : "match"}.` : `${elsewhere === 1 ? "1 order matches" : `${elsewhere} orders match`} on another day or in another view.`, action: <AdminButton kind="main" onClick={() => change({ view: "ALL", filters: { ...noFilters(), archive: "ALL" }, sort: "" })}>{elsewhere === 1 ? "Show it" : `Show all ${elsewhere}`}</AdminButton> } : undefined}
        notice={<>
          {!canTransition && !canUpdate && <AdminNote kind="information" id="orders-view-only" title="You can look, but not change orders." text={`Ask an admin for the permission “${permissionLabel("orders.transition")}”.`} />}
          {archivedNote}
        </>}
        selection={canTransition || canArchive || canExport ? {
          ids: new Set(selected.map(({ id }) => id)),
          onChange: (ids) => { if (!progress) setSelectedIds([...ids]); },
          label: (order) => order.publicReference,
          actions: <>
            {canTransition && (sharedStep ? <AdminButton size="small" aria-disabled={progress !== null || undefined} onClick={() => { if (!progress) ask(sharedStep, selected); }}>{stepLabel(sharedStep, selected.length)}</AdminButton> : <span>{noSharedStep}</span>)}
            <AdminButton size="small" icon={<Printer aria-hidden="true" />} onClick={printSelected}>{selected.length === 1 ? "Packing slip" : "Packing slips"}</AdminButton>
            {moreForSelected.length > 0 && <AdminRowActionMenu label="More for the selected orders" items={moreForSelected} />}
          </>,
        } : undefined}
        openId={address.open}
        preview={address.open && (open
          ? <OrderPreview order={open} products={products} sources={sources} canTransition={canTransition} saving={steppedVersion === `${open.id}:${open.version}`} error={stepError} onStep={(step) => takeStep(open, step)} onClose={() => setList({ open: "" })} />
          : detail.failure && <AdminListPreview id={address.open} title="Order" onClose={() => setList({ open: "" })}>
            <AdminListState icon={<FileQuestion aria-hidden="true" />} title={missing ? "This order does not exist" : "The order did not load"} text={missing || !detail.failure ? "It may have been deleted." : formatAdminQueryError(detail.failure, "The order did not load")}>{missing ? <AdminButton onClick={() => setList({ open: "" })}>Back to orders</AdminButton> : <AdminButton kind="main" onClick={detail.retry}>Try again</AdminButton>}</AdminListState>
          </AdminListPreview>)}
      />}

      {progress && <div className="ui-toast-region ui-orders-progress" role="status"><div className="ui-toast"><span>{STEPS[progress.step].doing} {progress.current} of {progress.total}</span><progress aria-hidden="true" max={progress.total} value={progress.current} /></div></div>}
      {checking?.step === "CONFIRMED" ? <ConfirmOrdersDialog orders={checking.orders} onClose={() => setChecking(null)} onConfirm={(channel) => {
        const [order] = checking.orders;
        if (checking.orders.length > 1 || order.id !== open?.id) return void runStep("CONFIRMED", checking.orders, channel);
        setChecking(null);
        void stepOpenOrder(order, "CONFIRMED", channel);
      }}>{checking.orders.length > 1 && <><p>{check?.summary}</p><CheckTable orders={checking.orders} products={products} /></>}</ConfirmOrdersDialog>
      : checking && check && <AdminConfirmDialog open title={`${stepLabel(checking.step, checking.orders.length)}${checking.orders.length === 1 ? ` ${checking.orders[0].publicReference}` : ""}?`} description={check.summary} cancelLabel="Back" confirmLabel={stepLabel(checking.step, checking.orders.length)} onCancel={() => setChecking(null)} onConfirm={() => { void runStep(checking.step, checking.orders); }}>
        <CheckTable orders={checking.orders} products={products} />
        {isHandover(checking.step) && check.later && <AdminNote kind="blocking-warning" title={check.later} text={checking.orders.length === 1 ? "Check that you have the right order." : "Check that you have the right orders."} />}
        {isHandover(checking.step) && check.unpaid > 0 && <AdminNote kind="blocking-warning" title={check.unpaid === 1 ? "One order is not paid." : `${check.unpaid} orders are not paid.`} text="You can still go on, and take the payment later." />}
      </AdminConfirmDialog>}
      {handing && <HandoverPanel key={handing.id} modal order={handing} products={products} methods={paymentMethods} canTransition={canTransition} canRecordPayment={canRecordPayment} onClose={() => setHandingId("")} onDone={() => { setSelectedIds((ids) => ids.filter((id) => id !== handing.id)); setResult(null); setHandingId(""); }} />}
      {deleting && (deleting.deletable[0]
        ? <DeleteOrderDialog publicReference={deleting.deletable[0].publicReference} description={`${deleting.deletable[0].isTest ? "This test order" : `The order of ${deleting.deletable[0].customerName}`} cannot be brought back.${holdsLitres(deleting.deletable[0]) ? " Its litres go back on sale." : ""}${deleting.deletable[0].isTest ? "" : " Archive it instead to keep it."}`} saving={deletingNow} failure={deleteFailure} onClose={() => setDeleting(null)} onDelete={(deletion) => { setDeleteFailure(null); void confirmDelete(deletion); }} />
        : <AdminConfirmDialog open blocked title={`${deleting.skippedPaid[0].publicReference} cannot be deleted`} description={`${STAYS_IN_SALES} Cancel or archive it instead.`} cancelLabel="Close" onCancel={() => setDeleting(null)} onConfirm={() => {}} />)}
      {slip && <BatchPackingSlip orders={slip.orders} date={slip.date} onClose={() => setSlip(null)} />}
    </main>
  );
}

/** Confirm asks how the customer was contacted. Berries that left the shop cannot be taken back. */
const asksFirst = (step: Step) => step === "CONFIRMED" || isHandover(step);

function CheckTable({ orders, products }: { orders: AdminOrder[]; products: ProductLabel[] }) {
  return <table className="ui-orders-check">
    <thead><tr><th scope="col">Customer</th><th scope="col">Berries</th><th scope="col">Total</th></tr></thead>
    <tbody>{orders.map((order) => <tr key={order.id}><td>{order.customerName}</td><td><OrderBerries order={order} products={products} /></td><td>{orderTotal(order)}</td></tr>)}</tbody>
  </table>;
}

const ArchivedMark = () => <span className="ui-order-archived"><Archive aria-hidden="true" />Archived</span>;

const noFilters = () => ({ preset: "", from: "", to: "", productId: "", method: "", status: "", source: "", sharedSeasonId: "", entry: "", archive: "" });

/** A link can choose something its list does not have, or has not loaded yet. */
function withChosen(options: Array<{ value: string; label: string }>, value: string, label: string) {
  return !value || options.some((option) => option.value === value) ? options : [...options, { value, label }];
}

/** Without payment access only `handoverUnpaid` says that an order is unpaid (#924). */
function describe(orders: AdminOrder[]) {
  const days = [...new Set(orders.map(({ fulfillmentDate }) => fulfillmentDate))];
  const counted = realOrders(orders);
  const litres = counted.length ? ordersLitres(counted) : orders.length > 1 ? "Test orders" : "Test order";
  const when = days.length > 1 ? "for several days" : `${orders.length > 1 ? "all " : ""}for ${orderDay(days[0])}`;
  const later = orders.map(({ fulfillmentDate }) => fulfillmentDate).filter((day) => day > shopToday());
  const laterDay = new Set(later).size === 1 ? orderDay(later[0]) : "a later day";
  return { summary: `${litres}${counted.length > 1 ? " in total" : ""}, ${when}`, later: later.length > 0 && `${orders.length === 1 ? "This order is" : later.length === 1 ? "One order is" : `${later.length} orders are`} for ${laterDay}.`, unpaid: orders.filter(({ paymentStatus, handoverUnpaid }) => paymentStatus === "UNPAID" || handoverUnpaid).length };
}

/** The order page's answer, in the shape of a row. */
function orderFromDetail({ order, paymentSummary, identityReview, handoverUnpaid }: OrderDetail): AdminOrder {
  return {
    ...order as unknown as AdminOrder,
    pendingIdentityReview: Boolean(identityReview),
    handoverUnpaid,
    ...(paymentSummary && { paidCents: paymentSummary.paidCents, refundedCents: paymentSummary.refundedCents, outstandingCents: paymentSummary.outstandingCents, toReturnCents: paymentSummary.toReturnCents, paymentStatus: paymentSummary.status }),
    status: order.status as OrderStatus,
  };
}
