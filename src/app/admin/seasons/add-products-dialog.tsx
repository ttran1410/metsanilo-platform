"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AdminEmptyState, AdminLoadingState } from "../presentation";
import { loadAdminQuery } from "../shared/admin-query-result";
import { AssignmentFields, ErrorActionNotice, SeasonDialog, toAssignmentPayload, toFormFailure, type AssignmentValues, type FormFailure } from "./season-forms";
import { formatRange, SALE_DATES_WARNING, sendSeasonCommand, type SharedSeason } from "./season-model";

type ProductOption = { id: string; nameFi: string; nameEn: string; active: boolean };

function readProducts(data: unknown): ProductOption[] | null {
  return Array.isArray(data) ? (data as Array<{ product: ProductOption }>).map((row) => row.product) : null;
}

/**
 * Adds several products at once, each with its own harvest. Every product is saved on its own: the ones that
 * succeed leave the form, and the ones that conflict stay selected with the reason.
 */
export function AddProductsDialog({ season, memberProductIds, enforced, onAdded, onClose }: { season: SharedSeason; memberProductIds: string[]; enforced: boolean; onAdded: (count: number) => void; onClose: () => void }) {
  const [products, setProducts] = useState<ProductOption[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [request, setRequest] = useState(0);
  const [selected, setSelected] = useState<Record<string, AssignmentValues>>({});
  const [failures, setFailures] = useState<Record<string, FormFailure>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void loadAdminQuery({
      path: "/api/admin/products",
      scope: "season-product-options",
      fallbackMessage: "Could not load products",
      signal: controller.signal,
      readData: readProducts,
      isCurrentRequest: () => !controller.signal.aborted,
      onSuccess: setProducts,
      onError: setLoadError,
    });
    return () => controller.abort();
  }, [request]);

  const retryLoad = useCallback(() => { setLoadError(""); setRequest((current) => current + 1); }, []);
  const options = products?.filter((product) => product.active && !memberProductIds.includes(product.id)) ?? [];
  const chosen = options.filter((product) => selected[product.id]);

  function toggle(productId: string, checked: boolean) {
    setSelected((current) => {
      const next = { ...current };
      if (checked) next[productId] = { startDate: season.startDate, endDate: season.endDate, status: "UPCOMING", targetLitres: "", notes: "" };
      else delete next[productId];
      return next;
    });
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
    setBusy(false);
    setFailures(failed);
    setSelected((current) => Object.fromEntries(Object.entries(current).filter(([productId]) => failed[productId])));
    const added = chosen.length - Object.keys(failed).length;
    if (added) onAdded(added);
    if (!Object.keys(failed).length) onClose();
  }

  const failedCount = Object.keys(failures).length;
  return <SeasonDialog title="Add products" description={`Choose the berries in this season and set when each one is harvested.${enforced ? "" : ` ${SALE_DATES_WARNING}`}`} onClose={() => { if (!busy) onClose(); }}>
    <form className="mt-4 grid gap-4" onSubmit={submit}>
      {failedCount > 0 && <ErrorActionNotice message={`${failedCount} ${failedCount === 1 ? "product was" : "products were"} not added. See the reasons below, then try again.`} />}
      {loadError && <ErrorActionNotice message={loadError} actionLabel="Try again" onAction={retryLoad} />}
      {!products && !loadError && <AdminLoadingState label="Loading products…" />}
      {products && !options.length && <AdminEmptyState title="No more products to add" description="Every active product is already in this season." />}
      {options.map((product) => <fieldset key={product.id} className="admin-record-card grid gap-4" disabled={busy}>
        <legend className="sr-only">{product.nameEn}</legend>
        <label className="field-checkbox"><input type="checkbox" checked={Boolean(selected[product.id])} onChange={(event) => toggle(product.id, event.target.checked)} /><span><strong>{product.nameEn}</strong> <span className="muted">{product.nameFi}</span></span></label>
        {selected[product.id] && <>
          {failures[product.id] && <p className="admin-field-error">{failures[product.id].message}</p>}
          <AssignmentFields values={selected[product.id]} onChange={(values) => setSelected((current) => ({ ...current, [product.id]: values }))} errors={failures[product.id]?.fields} seasonRange={formatRange(season)} />
        </>}
      </fieldset>)}
      <div className="admin-dialog-actions"><button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>{options.length > 0 && <button type="submit" className="btn" disabled={busy || !chosen.length}>{busy ? "Adding…" : chosen.length > 1 ? `Add ${chosen.length} products` : "Add product"}</button>}</div>
    </form>
  </SeasonDialog>;
}
