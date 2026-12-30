"use client";

import { useState, type SelectHTMLAttributes } from "react";
import type { previewSeasonReconciliation, ReconciliationGroup, ReconciliationReason } from "@/domain/season-reconciliation";
import { formatStorefrontDate } from "@/lib/format";
import { OrderStatusBadge } from "../../orders/list/order-presentation";
import { useAdminListAddress, useAdminListData } from "../../shared/use-admin-list";
import { AdminButton, AdminButtonLink, AdminField, AdminSelect } from "../../ui/admin-controls";
import { AdminList, AdminListPreview, usePhone, type AdminListColumn } from "../../ui/admin-list";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { FormDialog, useDialogForm } from "../season-dialogs";
import { bilingualName, dayOrderError, formatRange, litres, sendSeasonCommand } from "../season-model";
import { existingDays, REVIEW_ADDRESS, reviewRequestPath } from "./url-state";
import "../seasons.css";

type Preview = Awaited<ReturnType<typeof previewSeasonReconciliation>>;
type ReviewOrder = Preview["orders"][number];
type Option = ReviewOrder["options"][number];
/** The harvest chosen for an order, or null to remove its link. */
type Choice = Option | null;
type ChosenOrder = { order: ReviewOrder; choice: Choice };

const GROUPS: Record<ReconciliationGroup, { label: string; help: string; empty: { title: string; text: string } }> = {
  SUGGESTED: { label: "Clear match", help: "One harvest covers the order's date. Choose the orders that belong to it.", empty: { title: "No orders with a clear match", text: "Orders come here when exactly one harvest covers their date." } },
  AMBIGUOUS: { label: "Several matches", help: "More than one harvest covers the order's date. Choose the right one for each order.", empty: { title: "No orders with several matches", text: "Orders come here when more than one harvest covers their date." } },
  CONFLICT: { label: "Date conflict", help: "The order's date is outside its harvest. Choose another harvest, or confirm the one it was sold from.", empty: { title: "No orders with a date conflict", text: "Orders come here when their date is outside their harvest." } },
  MISSING: { label: "No match", help: "These orders cannot be linked yet. Add or extend a harvest that covers their date, then come back.", empty: { title: "No orders without a match", text: "Orders come here when no harvest covers their date." } },
  LINKED: { label: "Linked", help: "Orders someone has already reviewed. Change or remove a link if it is wrong.", empty: { title: "No linked orders yet", text: "Orders come here when somebody has saved their harvest." } },
};

const REASONS: Record<ReconciliationReason, string> = {
  NO_HARVEST: "No harvest of this product covers the date.",
  HARVEST_WITHOUT_SEASON: "The harvest for this date is not part of a season yet.",
  OUTSIDE_HARVEST_DATES: "The order's date is outside its harvest.",
};

const REMOVE = "remove";
const DAYS = ["First day", "Last day"] as const;
const harvestLabel = (option: Option) => `${option.season ? bilingualName(option.season) : "No season"}, ${formatRange(option)}${option.archived ? ", archived" : ""}`;
const orderCount = (count: number) => `${count} ${count === 1 ? "order" : "orders"}`;
const volumeOf = (chosen: ChosenOrder[]) => litres(chosen.reduce((sum, { order }) => sum + order.volumeMl, 0));
const productOf = (order: ReviewOrder) => bilingualName({ nameFi: order.productNameFi, nameEn: order.productNameEn });
const dayOf = (order: ReviewOrder) => formatStorefrontDate(order.fulfillmentDate, "en");
const whyOf = (order: ReviewOrder) => [order.reason && REASONS[order.reason], order.finishFirst && "A completed or archived harvest fits this order. Finish or cancel the order first, then link it."].filter(Boolean).join(" ");
const otherHarvests = (order: ReviewOrder) => order.options.filter((option) => option.assignmentId !== order.linkedAssignmentId);
const canChoose = (order: ReviewOrder) => order.linkedAssignmentId !== null || order.options.length > 0;

/** Links orders to the harvest they belong to, for the season reports (#486). */
export function ReconciliationView({ canReadOrders }: { canReadOrders: boolean }) {
  const phone = usePhone();
  const [address, change] = useAdminListAddress(REVIEW_ADDRESS);
  const { view } = address;
  const { productId } = address.filters;
  const { from, to } = existingDays(address.filters);
  const dayError = dayOrderError(DAYS, { startDate: from, endDate: to });
  const list = useAdminListData<Preview>(dayError ? null : reviewRequestPath(address), "season-reconciliation", "Orders");
  // Days in the wrong order load no orders, but a page opened with them still needs the products. One day keeps the orders it reads few.
  const fallback = useAdminListData<Preview>(dayError && !list.latest ? reviewRequestPath({ view, page: 1, filters: { productId: "", from: to, to } }) : null, "season-reconciliation", "Products");
  const products = (list.latest ?? fallback.latest)?.products;

  const [choices, setChoices] = useState<Record<string, Choice | undefined>>({});
  const [saving, setSaving] = useState<ChosenOrder[] | null>(null);
  // Choices carry the versions they were made against, so they never outlive the orders they were made on.
  const [shown, setShown] = useState(list.data);
  if (shown !== list.data) {
    setShown(list.data);
    setChoices({});
    setSaving(null);
  }

  const orders = list.data?.orders ?? [];
  const chosen = orders.flatMap((order): ChosenOrder[] => {
    const choice = choices[order.id];
    return choice === undefined ? [] : [{ order, choice }];
  });
  const open = orders.find(({ id }) => id === address.open);
  const counts = dayError ? undefined : list.latest?.counts;
  const waiting = REVIEW_ADDRESS.views.find((group) => group !== view && group !== "LINKED" && counts?.[group]);

  function choose(orderId: string, choice: Choice | undefined) {
    setChoices((current) => ({ ...current, [orderId]: choice }));
  }

  /** The old rows stay until the new ones arrive, but nothing on them may be saved again. */
  function loadAgain() {
    setSaving(null);
    // First the dialog gives the focus back to the selection bar. The list then moves it to a row, because the bar goes.
    setTimeout(() => setChoices({}));
    list.reload();
  }

  async function save(saved: ChosenOrder[], reason: string) {
    const result = await sendSeasonCommand<{ changed: number; unchanged: number }>("/reconciliation/apply", "POST", {
      reason,
      choices: saved.map(({ order, choice }) => ({ orderId: order.id, expectedVersion: order.version, ...(choice ? { assignmentId: choice.assignmentId, assignmentVersion: choice.version } : { assignmentId: null }) })),
    });
    loadAgain();
    showAdminToast(`${orderCount(result.changed + result.unchanged)} saved`);
    // Most saved orders move to another view.
    if (saved.some(({ order }) => order.id === address.open)) change({ open: "" });
  }

  const harvest: AdminListColumn<ReviewOrder> = view === "MISSING"
    ? { id: "why", label: "Why", width: "34%", cell: (order) => <span className="ui-link-why">{whyOf(order)}</span> }
    : { id: "harvest", label: "Harvest", width: "34%", cell: (order) => <>
      {view === "SUGGESTED" ? <span className="ui-list-line" title={harvestLabel(order.options[0])}>{harvestLabel(order.options[0])}</span>
        : canChoose(order) ? <label className="ui-link-choice"><span className="sr-only">Harvest for {order.publicReference}</span><HarvestSelect order={order} choice={choices[order.id]} onChoose={(choice) => choose(order.id, choice)} /></label>
          : !order.finishFirst && "No harvest can be chosen for this date yet."}
      {whyOf(order) && <small className="ui-link-why">{whyOf(order)}</small>}
    </> };

  return <main className="contents">
    <AdminList
      one="order"
      many="orders"
      views={REVIEW_ADDRESS.views.map((id) => ({ id, label: GROUPS[id].label, count: counts?.[id] }))}
      view={view}
      filters={[
        { name: "productId", label: "Product", value: productId, options: [...(products ?? []).map((product) => ({ value: product.id, label: bilingualName(product) })), ...(productId && !products?.some(({ id }) => id === productId) ? [{ value: productId, label: products ? "Product not available" : "Selected product" }] : [])] },
        { name: "from", label: DAYS[0], value: from, more: true },
        { name: "to", label: DAYS[1], value: to, more: true, error: dayError },
      ]}
      rows={dayError ? [] : list.data?.orders ?? null}
      total={list.data?.total ?? 0}
      // The last page can be gone after a save; the server then answers with the one before.
      page={list.data?.page ?? address.page}
      pageSize={list.latest?.pageSize ?? 25}
      fixedPageSize
      failure={list.failure}
      onRetry={list.retry}
      onChange={change}
      rowId={({ id }) => id}
      columns={[
        { id: "order", label: "Order", width: "132px", cell: (order) => <><strong>{order.publicReference}</strong>{order.historicalEntry && <small>Entered afterwards</small>}</> },
        { id: "product", label: "Product", cell: (order) => <span className="ui-list-line">{productOf(order)}</span> },
        { id: "day", label: "Day", width: "112px", cell: dayOf },
        { id: "litres", label: "Litres", width: "80px", align: "right", cell: (order) => litres(order.volumeMl) },
        { id: "status", label: "Status", width: "150px", wide: true, cell: (order) => <OrderStatusBadge status={order.status} /> },
        harvest,
      ]}
      phoneRow={(order) => <><span className="ui-list-phone-first"><strong>{order.publicReference}</strong><OrderStatusBadge status={order.status} /></span><span>{productOf(order)}, {dayOf(order)}, {litres(order.volumeMl)}</span></>}
      empty={{ ...GROUPS[view].empty, done: view !== "LINKED", action: waiting && <AdminButton onClick={() => change({ view: waiting })}>See “{GROUPS[waiting].label}”</AdminButton> }}
      impossible={dayError && `${dayError}.`}
      notice={<>
        <AdminNote kind="information" id="review-orders-links" text="A link only tells the season reports which harvest an order belongs to. Capacity, prices, payments and order status stay the same." />
        {orders.length > 0 && <p className="ui-link-help">{GROUPS[view].help} {litres(list.data!.totalVolumeMl)} in all.</p>}
      </>}
      selection={view === "MISSING" ? undefined : {
        ids: new Set(chosen.map(({ order }) => order.id)),
        onChange: (ids) => setChoices(Object.fromEntries(orders.filter(({ id }) => ids.has(id)).map((order) => [order.id, choices[order.id] ?? order.options[0]]))),
        label: (order) => order.publicReference,
        inRow: view !== "SUGGESTED",
        actions: <><span>{volumeOf(chosen)}</span><AdminButton size="small" onClick={() => setSaving(chosen)}>Save {orderCount(chosen.length)}</AdminButton></>,
      }}
      openId={address.open}
      preview={open && <OrderPreview order={open} view={view} phone={phone} canReadOrders={canReadOrders} choice={choices[open.id]} onChoose={(choice) => choose(open.id, choice)} onSave={(choice) => setSaving([{ order: open, choice }])} onClose={() => change({ open: "" })} />}
    />
    {!phone && <p className="sr-only" role="status">{chosen.length > 0 && `${chosen.length} selected of ${orders.length}, ${volumeOf(chosen)}`}</p>}
    {saving && <ReasonDialog chosen={saving} onSave={(reason) => save(saving, reason)} onClose={() => setSaving(null)} onLoadLatest={loadAgain} />}
  </main>;
}

/** A phone has no selection, so there one order is saved from here. */
function OrderPreview({ order, view, phone, canReadOrders, choice, onChoose, onSave, onClose }: { order: ReviewOrder; view: ReconciliationGroup; phone: boolean; canReadOrders: boolean; choice: Choice | undefined; onChoose: (choice: Choice | undefined) => void; onSave: (choice: Choice) => void; onClose: () => void }) {
  const chooses = view !== "MISSING" && view !== "SUGGESTED" && canChoose(order);
  const ready = view === "SUGGESTED" ? order.options[0] : choice;
  const saves = phone && (chooses || view === "SUGGESTED");
  const why = whyOf(order);
  return <AdminListPreview id={order.id} title={order.publicReference} badge={<OrderStatusBadge status={order.status} />} onClose={onClose} actions={(saves || canReadOrders) && <>
    {saves && <AdminButton kind="main" disabled={ready === undefined} onClick={() => { if (ready !== undefined) onSave(ready); }}>Save order</AdminButton>}
    {canReadOrders && <AdminButtonLink href={`/admin/orders/${order.id}`}>Open order</AdminButtonLink>}
  </>}>
    {why && <AdminNote kind="blocking-warning" text={why} />}
    <dl>
      <div><dt>Product</dt><dd>{productOf(order)}</dd></div>
      <div><dt>Day</dt><dd>{dayOf(order)}</dd></div>
      <div><dt>Litres</dt><dd>{litres(order.volumeMl)}</dd></div>
      {order.historicalEntry && <div><dt>Entered</dt><dd>Afterwards</dd></div>}
      <div><dt>Harvest now</dt><dd>{order.current ? harvestLabel(order.current) : "None"}</dd></div>
      {view === "SUGGESTED" && <div><dt>Matching harvest</dt><dd>{harvestLabel(order.options[0])}</dd></div>}
    </dl>
    {chooses && <AdminField label="Harvest">{(control) => <HarvestSelect {...control} order={order} choice={choice} onChoose={onChoose} />}</AdminField>}
    {view !== "MISSING" && !canChoose(order) && !order.finishFirst && <p>No harvest can be chosen for this date yet.</p>}
  </AdminListPreview>;
}

function HarvestSelect({ order, choice, onChoose, ...control }: { order: ReviewOrder; choice: Choice | undefined; onChoose: (choice: Choice | undefined) => void } & Omit<SelectHTMLAttributes<HTMLSelectElement>, "value" | "onChange">) {
  const options = otherHarvests(order);
  return <AdminSelect {...control} value={choice === undefined ? "" : choice?.assignmentId ?? REMOVE} onChange={({ target: { value } }) => onChoose(value === REMOVE ? null : options.find((option) => option.assignmentId === value))}>
    <option value="">{order.linkedAssignmentId && order.current ? `Keep: ${harvestLabel(order.current)}` : "Choose a harvest…"}</option>
    {options.map((option) => <option key={option.assignmentId} value={option.assignmentId}>{option.assignmentId === order.originalAssignmentId ? "Sold from: " : ""}{harvestLabel(option)}</option>)}
    {order.linkedAssignmentId && <option value={REMOVE}>Remove the link</option>}
  </AdminSelect>;
}

function ReasonDialog({ chosen, onSave, onClose, onLoadLatest }: { chosen: ChosenOrder[]; onSave: (reason: string) => Promise<void>; onClose: () => void; onLoadLatest: () => void }) {
  const [reason, setReason] = useState("");
  const form = useDialogForm(() => ({ reason: reason.trim().length < 2 ? "Write a reason." : undefined }), () => onSave(reason.trim()));
  return <FormDialog title={`Save ${orderCount(chosen.length)}`} description={`${volumeOf(chosen)} in total. The reason is saved in the audit log for each order.`} submitLabel="Save changes" form={form} onClose={onClose} onLoadLatest={onLoadLatest}>
    <AdminField label="Reason" error={form.errors.reason} hint="For example: matched against the 2026 delivery list. Do not write customer details.">{(control) => <textarea {...control} rows={2} maxLength={500} value={reason} onChange={(event) => { setReason(event.target.value); form.typed("reason"); }} />}</AdminField>
  </FormDialog>;
}
