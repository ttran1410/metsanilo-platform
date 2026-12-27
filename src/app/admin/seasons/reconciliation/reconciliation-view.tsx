"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { previewSeasonReconciliation, ReconciliationGroup, ReconciliationReason } from "@/domain/season-reconciliation";
import { formatStorefrontDate } from "@/lib/format";
import { AdminEmptyState, AdminFilterBar, AdminLoadingState, AdminNotice, AdminPageHeader, AdminRecordCard, AdminSelectionToolbar, AdminStatusBadge } from "../../presentation";
import { loadAdminQuery } from "../../shared/admin-query-result";
import { DayInput } from "../../shared/day-input";
import { dayOrderError, ErrorActionNotice, Field, FormDialog, useSave } from "../season-forms";
import { bilingualName, formatRange, litres, sendSeasonCommand } from "../season-model";
import { parseReviewUrlState, serializeReviewUrlState, type ReviewUrlState } from "./url-state";

type Preview = Awaited<ReturnType<typeof previewSeasonReconciliation>>;
type ReviewOrder = Preview["orders"][number];
type Option = ReviewOrder["options"][number];
/** The harvest chosen for an order, or null to remove its link. */
type Choices = Record<string, Option | null>;

const GROUPS: Array<{ key: ReconciliationGroup; label: string; help: string; empty: string }> = [
  { key: "SUGGESTED", label: "Clear match", help: "One harvest covers the order's date. Tick the orders that belong to it.", empty: "No orders with a clear match" },
  { key: "AMBIGUOUS", label: "Several matches", help: "More than one harvest covers the order's date. Choose the right one for each order.", empty: "No orders with several matches" },
  { key: "CONFLICT", label: "Date conflict", help: "The order's date is outside its harvest. Choose another harvest, or confirm the one it was sold from.", empty: "No orders with a date conflict" },
  { key: "MISSING", label: "No match", help: "These orders cannot be linked yet. Add or extend a harvest that covers their date, then come back.", empty: "No orders without a match" },
  { key: "LINKED", label: "Linked", help: "Orders someone has already reviewed. Change or remove a link if it is wrong.", empty: "No linked orders yet" },
];

const REASONS: Record<ReconciliationReason, string> = {
  NO_HARVEST: "No harvest of this product covers the date.",
  HARVEST_WITHOUT_SEASON: "The harvest for this date is not part of a season yet.",
  OUTSIDE_HARVEST_DATES: "The order's date is outside its harvest.",
};

const REMOVE = "remove";
const harvestLabel = (option: Option) => `${option.season ? bilingualName(option.season) : "No season"}, ${formatRange(option)}${option.archived ? ", archived" : ""}`;
const orderCount = (count: number) => `${count} ${count === 1 ? "order" : "orders"}`;
const volumeOf = (orders: ReviewOrder[]) => litres(orders.reduce((sum, order) => sum + order.volumeMl, 0));
const NO_FILTERS = { productId: "", from: "", to: "" };
const DAYS = ["First day", "Last day"] as const;
const statusLabel = (status: string) => { const words = status.replaceAll("_", " ").toLowerCase(); return words[0].toUpperCase() + words.slice(1); };

export function ReconciliationView({ canReadOrders, canReadSeasons }: { canReadOrders: boolean; canReadSeasons: boolean }) {
  const view = parseReviewUrlState(useSearchParams());
  const query = serializeReviewUrlState(view);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [products, setProducts] = useState<Preview["products"]>([]);
  const [error, setError] = useState("");
  const [choices, setChoices] = useState<Choices>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState("");
  const [reloads, setReloads] = useState(0);
  const dayError = dayOrderError(DAYS, { startDate: view.from, endDate: view.to });

  const reload = useCallback(() => setReloads((count) => count + 1), [setReloads]);
  // Choices carry the versions they were made against, so they never outlive the orders they were made on.
  const [shown, setShown] = useState({ query, reloads });
  if (shown.query !== query || shown.reloads !== reloads) {
    setShown({ query, reloads });
    setPreview(null);
    setError("");
    setChoices({});
    if (shown.query !== query) { setSaved(""); setSaving(false); }
  }

  useEffect(() => {
    if (dayError) return;
    const controller = new AbortController();
    void loadAdminQuery<Preview>({
      path: `/api/admin/seasons/reconciliation/preview?${query}`,
      scope: "season-reconciliation",
      fallbackMessage: "Could not load orders",
      signal: controller.signal,
      readData: (data) => data ? data as Preview : null,
      isCurrentRequest: () => !controller.signal.aborted,
      onSuccess: (data) => { setPreview(data); setProducts(data.products); },
      onError: setError,
    });
    return () => controller.abort();
  }, [query, dayError, reloads]);

  // Days in the wrong order load no orders, but a page opened with them still needs the product filter's choices.
  const needsProducts = Boolean(dayError) && !products.length;
  useEffect(() => {
    if (!needsProducts) return;
    const controller = new AbortController();
    void loadAdminQuery<Preview>({
      // One day keeps the orders it reads few.
      path: `/api/admin/seasons/reconciliation/preview?from=${view.to}&to=${view.to}`,
      scope: "season-reconciliation",
      fallbackMessage: "Could not load products",
      signal: controller.signal,
      readData: (data) => data ? data as Preview : null,
      isCurrentRequest: () => !controller.signal.aborted,
      onSuccess: (data) => setProducts(data.products),
      onError: setError,
    });
    return () => controller.abort();
  }, [needsProducts, view.to, reloads]);

  /** Each choice is a step for Back; typing a date replaces the current one. A changed group or filter starts at page 1. */
  function show(patch: Partial<ReviewUrlState>, write: "pushState" | "replaceState" = "pushState") {
    // Pass null, not window.history.state: with its own state Next would skip updating useSearchParams.
    window.history[write](null, "", `${window.location.pathname}?${serializeReviewUrlState({ ...view, page: 1, ...patch })}`);
  }

  const group = GROUPS.find((candidate) => candidate.key === view.group)!;
  const rows = preview?.orders ?? [];
  const chosen = rows.filter((order) => choices[order.id] !== undefined);
  const filtered = Boolean(view.productId || view.from || view.to);
  const pageCount = preview ? Math.max(1, Math.ceil(preview.total / preview.pageSize)) : 1;

  function choose(orderId: string, option: Option | null | undefined) {
    setChoices((current) => {
      const next = { ...current };
      if (option === undefined) delete next[orderId];
      else next[orderId] = option;
      return next;
    });
  }

  async function save(reason: string) {
    const result = await sendSeasonCommand<{ changed: number; unchanged: number }>("/reconciliation/apply", "POST", {
      reason,
      choices: chosen.map((order) => {
        const option = choices[order.id];
        return { orderId: order.id, expectedVersion: order.version, ...(option ? { assignmentId: option.assignmentId, assignmentVersion: option.version } : { assignmentId: null }) };
      }),
    });
    setSaving(false);
    setSaved(`Saved ${orderCount(result.changed + result.unchanged)}.`);
    reload();
  }

  return <main className="shell admin-seasons pb-10">
    {canReadSeasons && <Link className="back-link" href="/admin/seasons">← Seasons</Link>}
    <AdminPageHeader eyebrow="Seasons" title="Review order seasons" description="Link orders to the harvest they belong to, so season reports count them. Capacity, prices, payments and order status stay the same." />
    <div className="mt-5 grid gap-4">
      <AdminFilterBar onClear={filtered ? () => show(NO_FILTERS) : undefined}>
        <Field label="Product" name="productId">{(props) => <select {...props} value={view.productId} onChange={(event) => show({ productId: event.target.value })}>
          <option value="">All products</option>
          {view.productId && !products.some((product) => product.id === view.productId) && <option value={view.productId}>{preview ? "Product not available" : "Selected product"}</option>}
          {products.map((product) => <option key={product.id} value={product.id}>{bilingualName(product)}</option>)}
        </select>}</Field>
        <Field label={DAYS[0]} name="from">{(props) => <DayInput {...props} value={view.from} onDay={(from) => show({ from }, "replaceState")} />}</Field>
        <Field label={DAYS[1]} name="to" error={dayError}>{(props) => <DayInput {...props} min={view.from || undefined} value={view.to} onDay={(to) => show({ to }, "replaceState")} />}</Field>
      </AdminFilterBar>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Orders to show">
        {GROUPS.map(({ key, label }) => <button key={key} type="button" className={`btn${key === view.group ? "" : " btn-secondary"}`} aria-pressed={key === view.group} disabled={saving} onClick={() => show({ group: key })}>{label}{preview && ` (${preview.counts[key]})`}</button>)}
      </div>
      <p className="muted">{group.help}</p>
      <p role="status" className="font-bold">{preview && `${orderCount(preview.total)} · ${litres(preview.totalVolumeMl)}`}</p>
      {saved && <AdminNotice tone="success" live>{saved}</AdminNotice>}
      {error && <ErrorActionNotice message={error} actionLabel="Try again" onAction={reload} />}
      {!preview && !error && !dayError && <AdminLoadingState label="Loading orders…" />}
      {preview && !rows.length && <AdminEmptyState title={group.empty} description={filtered ? "Change or clear the filters to see other orders." : undefined} />}
      {rows.length > 0 && view.group === "SUGGESTED" && <button type="button" className="btn btn-secondary justify-self-start" onClick={() => setChoices(Object.fromEntries(rows.map((order) => [order.id, order.options[0]])))}>Select all on this page</button>}
      {rows.length > 0 && <ul className="grid gap-3" aria-label={group.label}>{rows.map((order) => <li key={order.id}>
        <AdminRecordCard selected={choices[order.id] !== undefined} className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-bold">{canReadOrders ? <Link className="underline" href={`/admin/orders/${order.id}`}>{order.publicReference}</Link> : order.publicReference}</h2>
              <p className="muted text-sm">{bilingualName({ nameFi: order.productNameFi, nameEn: order.productNameEn })} · {formatStorefrontDate(order.fulfillmentDate, "en")} · {litres(order.volumeMl)}{order.historicalEntry && " · Entered afterwards"}</p>
            </div>
            <AdminStatusBadge status={order.status} label={statusLabel(order.status)} />
          </div>
          {order.reason && <p className="text-sm">{REASONS[order.reason]}{order.current && ` Now: ${harvestLabel(order.current)}.`}</p>}
          {order.finishFirst && <p className="text-sm">A completed or archived harvest fits this order. Finish or cancel the order first, then link it.</p>}
          <OrderChoice order={order} group={view.group} choice={choices[order.id]} onChoose={(option) => choose(order.id, option)} />
        </AdminRecordCard>
      </li>)}</ul>}
      {preview && pageCount > 1 && <nav className="flex flex-wrap items-center gap-3" aria-label="Pages">
        <button type="button" className="btn btn-secondary" disabled={preview.page <= 1} onClick={() => show({ page: preview.page - 1 })}>Previous</button>
        <span>Page {preview.page} of {pageCount}</span>
        <button type="button" className="btn btn-secondary" disabled={preview.page >= pageCount} onClick={() => show({ page: preview.page + 1 })}>Next</button>
      </nav>}
    </div>
    {rows.length > 0 && view.group !== "MISSING" && <AdminSelectionToolbar count={chosen.length} total={rows.length} detail={volumeOf(chosen)}>
      <button type="button" className="btn" onClick={() => { setSaved(""); setSaving(true); }}>Save {orderCount(chosen.length)}</button>
      <button type="button" className="btn btn-secondary" onClick={() => setChoices({})}>Clear</button>
    </AdminSelectionToolbar>}
    {saving && <ReasonDialog count={chosen.length} volume={volumeOf(chosen)} onSave={save} onClose={() => setSaving(false)} onLoadLatest={() => { setSaving(false); reload(); }} />}
  </main>;
}

function OrderChoice({ order, group, choice, onChoose }: { order: ReviewOrder; group: ReconciliationGroup; choice: Option | null | undefined; onChoose: (option: Option | null | undefined) => void }) {
  if (group === "MISSING") return null;
  if (group === "SUGGESTED") {
    const [option] = order.options;
    return <label className="field-checkbox"><input type="checkbox" checked={choice !== undefined} onChange={(event) => onChoose(event.target.checked ? option : undefined)} /><span><span className="sr-only">Link {order.publicReference} to </span>{harvestLabel(option)}</span></label>;
  }
  const options = order.options.filter((option) => option.assignmentId !== order.linkedAssignmentId);
  if (!options.length && !order.linkedAssignmentId) return order.finishFirst ? null : <p className="muted text-sm">No harvest can be chosen for this date yet.</p>;
  return <Field label={`Harvest for ${order.publicReference}`} name="harvest">{(props) => <select {...props} value={choice === undefined ? "" : choice?.assignmentId ?? REMOVE} onChange={(event) => {
    const { value } = event.target;
    onChoose(value === REMOVE ? null : options.find((option) => option.assignmentId === value));
  }}>
    <option value="">{order.linkedAssignmentId && order.current ? `Keep: ${harvestLabel(order.current)}` : "Choose a harvest…"}</option>
    {options.map((option) => <option key={option.assignmentId} value={option.assignmentId}>{option.assignmentId === order.originalAssignmentId ? "Sold from: " : ""}{harvestLabel(option)}</option>)}
    {order.linkedAssignmentId && <option value={REMOVE}>Remove the link</option>}
  </select>}</Field>;
}

function ReasonDialog({ count, volume, onSave, onClose, onLoadLatest }: { count: number; volume: string; onSave: (reason: string) => Promise<void>; onClose: () => void; onLoadLatest: () => void }) {
  const [reason, setReason] = useState("");
  const form = useSave(() => onSave(reason.trim()));
  return <FormDialog title={`Save ${orderCount(count)}`} description={`${volume} in total. The reason is saved in the audit log for each order.`} submitLabel="Save changes" form={form} onClose={onClose} onLoadLatest={onLoadLatest}>
    <Field label="Reason" name="reason" error={form.failure?.fields.reason} hint="For example: matched against the 2026 delivery list. Do not write customer details.">{(props) => <textarea {...props} rows={2} required minLength={2} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />}</Field>
  </FormDialog>;
}
