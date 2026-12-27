"use client";

import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import type { listSeasonProductOptions } from "@/domain/shared-seasons";
import { AdminEmptyState, AdminFieldError, AdminLoadingState } from "../presentation";
import { loadAdminQuery } from "../shared/admin-query-result";
import { ErrorActionNotice, Field, HARVEST_DAYS, harvestDayError, HarvestOptionFields, SeasonDialog, toAssignmentPayload, toFormFailure, type AssignmentValues, type FormFailure } from "./season-forms";
import { bilingualName, formatRange, SALE_DATES_WARNING, sendSeasonCommand, type SharedSeason } from "./season-model";

type ProductOption = Awaited<ReturnType<typeof listSeasonProductOptions>>[number];

/** The one thing to fix before this product can join: wrong or taken dates we already know of, else why the server refused it. */
function problemOf(product: ProductOption, values: AssignmentValues, failure: FormFailure | undefined) {
  const { startDate, endDate } = values;
  const order = harvestDayError(values);
  if (order) return order;
  const taken = startDate && startDate <= endDate && product.harvests.find((harvest) => harvest.startDate <= endDate && startDate <= harvest.endDate);
  if (taken) return `Overlaps ${taken.label}`;
  return failure && (Object.values(failure.fields).join(". ") || failure.message);
}

/**
 * Adds several products at once, each with its own harvest. Every product is saved on its own: the ones that
 * succeed leave the form, and the ones that conflict stay selected with the reason.
 */
export function AddProductsDialog({ season, enforced, onAdded, onClose }: { season: SharedSeason; enforced: boolean; onAdded: (count: number) => void; onClose: () => void }) {
  const [products, setProducts] = useState<ProductOption[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [request, setRequest] = useState(0);
  const [selected, setSelected] = useState<Record<string, AssignmentValues>>({});
  const [failures, setFailures] = useState<Record<string, FormFailure>>({});
  const [failedCount, setFailedCount] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void loadAdminQuery({
      path: `/api/admin/seasons/${season.id}/product-options`,
      scope: "season-product-options",
      fallbackMessage: "Could not load products",
      signal: controller.signal,
      readData: (data) => Array.isArray(data) ? data as ProductOption[] : null,
      isCurrentRequest: () => !controller.signal.aborted,
      onSuccess: setProducts,
      onError: setLoadError,
    });
    return () => controller.abort();
  }, [request, season.id]);

  const retryLoad = useCallback(() => { setLoadError(""); setRequest((current) => current + 1); }, []);
  const chosen = products?.filter((product) => selected[product.id]) ?? [];

  /** Undefined values take the product out again. A refusal was about the old values, so it goes with them. */
  function change(productId: string, values: AssignmentValues | undefined) {
    const without = <Value,>(record: Record<string, Value>) => Object.fromEntries(Object.entries(record).filter(([id]) => id !== productId));
    setSelected((current) => values ? { ...current, [productId]: values } : without(current));
    setFailures(without);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const failed: Record<string, FormFailure> = {};
    for (const product of chosen) {
      try {
        await sendSeasonCommand(`/${season.id}/products`, "POST", { productId: product.id, ...toAssignmentPayload(selected[product.id]) });
      } catch (error) {
        failed[product.id] = toFormFailure(error);
      }
    }
    const refused = Object.keys(failed).length;
    setBusy(false);
    setFailures(failed);
    setFailedCount(refused);
    setSelected((current) => Object.fromEntries(Object.entries(current).filter(([productId]) => failed[productId])));
    setProducts((current) => current && current.filter((product) => failed[product.id] || !chosen.includes(product)));
    if (chosen.length > refused) onAdded(chosen.length - refused);
    if (!refused) onClose();
  }

  return <SeasonDialog title="Add products" list description={`Choose the berries in this season and set when each one is harvested. The season runs ${formatRange(season)}; to use other dates, extend it first.${enforced ? "" : ` ${SALE_DATES_WARNING}`}`} onClose={() => { if (!busy) onClose(); }}>
    <form className="mt-4 grid gap-4" onSubmit={submit}>
      {failedCount > 0 && <ErrorActionNotice message={`${failedCount} ${failedCount === 1 ? "product was" : "products were"} not added. See the reasons below, then try again.`} />}
      {loadError && <ErrorActionNotice message={loadError} actionLabel="Try again" onAction={retryLoad} />}
      {!products && !loadError && <AdminLoadingState label="Loading products…" />}
      {products && !products.length && <AdminEmptyState title="No more products to add" description="Every active product is already in this season." />}
      {products && products.length > 0 && <div className="admin-dialog-scroll grid content-start gap-2">
        {products.map((product) => <ProductRow key={product.id} product={product} values={selected[product.id]} problem={selected[product.id] && problemOf(product, selected[product.id], failures[product.id])} disabled={busy}
          onToggle={(checked) => change(product.id, checked ? { startDate: season.startDate, endDate: season.endDate, status: "UPCOMING", targetLitres: "", notes: "" } : undefined)} onChange={(values) => change(product.id, values)} />)}
      </div>}
      <div className="admin-dialog-actions items-center">
        {products && products.length > 0 && <span className="mr-auto" role="status">{chosen.length} of {products.length} chosen</span>}
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
        {products && products.length > 0 && <button type="submit" className="btn" disabled={busy || !chosen.length}>{busy ? "Adding…" : chosen.length > 1 ? `Add ${chosen.length} products` : "Add product"}</button>}
      </div>
    </form>
  </SeasonDialog>;
}

function ProductRow({ product, values, problem, disabled, onToggle, onChange }: { product: ProductOption; values: AssignmentValues | undefined; problem: string | undefined; disabled: boolean; onToggle: (checked: boolean) => void; onChange: (values: AssignmentValues) => void }) {
  const problemId = useId();
  const name = bilingualName(product);
  const checkbox = <label className="field-checkbox col-span-2 sm:col-span-1"><input type="checkbox" checked={Boolean(values)} onChange={(event) => onToggle(event.target.checked)} /><span><strong>{name}</strong></span></label>;
  const dateField = (key: "startDate" | "endDate", label: string) => values && <Field label={label} name={key}>{(props) => <input {...props} type="date" required min={key === "endDate" ? values.startDate : undefined} max="9999-12-31" aria-invalid={Boolean(problem)} aria-describedby={problem ? problemId : undefined} value={values[key]} onChange={(event) => onChange({ ...values, [key]: event.target.value })} />}</Field>;
  return <fieldset className="admin-record-card grid gap-2" disabled={disabled}>
    <legend className="sr-only">{name}</legend>
    <div>
      <div className="grid grid-cols-2 items-center gap-x-3 gap-y-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">{checkbox}{dateField("startDate", HARVEST_DAYS[0])}{dateField("endDate", HARVEST_DAYS[1])}</div>
      <AdminFieldError id={problemId} message={problem} />
    </div>
    {/* A value the browser refuses must be on screen, or the form would not say why it does not save. */}
    {values && <details onInvalidCapture={(event) => { event.currentTarget.open = true; }}>
      <summary className="cursor-pointer">More options</summary>
      <div className="mt-2 grid gap-4"><HarvestOptionFields isNew values={values} onChange={onChange} /></div>
    </details>}
  </fieldset>;
}
