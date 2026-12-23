"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ProductSales } from "@/domain/product-sales";
import { saleDatesText } from "../../product-sales-display";
import { AdminLoadingState, AdminNotice } from "../../../presentation";
import { fetchAdminQuery, formatAdminQueryError, isAbortError } from "../../../shared/admin-query-result";

type LoadedDetail = { product: Product; impact: ProductImpact; sales: ProductSales };
type ProductImpact = { activeOrders: number; availabilityRows: number };

/** Client-side load of the product; errors render before the loading state so a failed load never spins forever (#588). */
type ProductLoad = { state: "loading" } | { state: "loaded" } | { state: "not-found" } | { state: "failed"; message: string };

const loadFallbackMessage = "Product request failed";

type Product = {
  id: string;
  code: string;
  slug: string;
  nameFi: string;
  nameEn: string;
  descriptionFi: string;
  descriptionEn: string;
  availableFrom: string;
  availableThrough: string;
  active: boolean;
  showOnHomepage: boolean;
  showOnReserve: boolean;
};

export function ProductEditView({
  initial,
  impact,
  sales,
  productId,
  loadInitialFromApi = false,
  canEditCopy = true,
  canEditProduct = true,
}: {
  /** Names and descriptions need `catalog.product.copy`; codes, dates, and visibility need `catalog.product.write` (#603). */
  canEditCopy?: boolean;
  canEditProduct?: boolean;
  initial?: Product;
  impact?: ProductImpact;
  sales?: ProductSales;
  productId?: string;
  loadInitialFromApi?: boolean;
}) {
  const router = useRouter();
  const [product, setProduct] = useState(initial);
  const [productImpact, setProductImpact] = useState(impact);
  const [productSales, setProductSales] = useState(sales);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [load, setLoad] = useState<ProductLoad>({ state: "loading" });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!loadInitialFromApi || !productId) return;
    const controller = new AbortController();
    fetchAdminQuery<LoadedDetail>({
      path: `/api/admin/products/${productId}`,
      scope: "product-edit-detail",
      fallbackMessage: loadFallbackMessage,
      signal: controller.signal,
      readData: (data) => {
        const detail = data as Partial<LoadedDetail> | null;
        return detail?.product && detail.impact && detail.sales ? { product: detail.product, impact: detail.impact, sales: detail.sales } : null;
      },
    })
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.ok) {
          setProduct(result.data.product);
          setProductImpact(result.data.impact);
          setProductSales(result.data.sales);
          setLoad({ state: "loaded" });
        } else if (result.status === 404) setLoad({ state: "not-found" });
        else setLoad({ state: "failed", message: formatAdminQueryError(result, loadFallbackMessage) });
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted || isAbortError(caught)) return;
        setLoad({ state: "failed", message: `${loadFallbackMessage}. Check your connection and try again.` });
      });
    return () => controller.abort();
  }, [loadInitialFromApi, productId, reloadKey]);

  if (!product || !productImpact || !productSales) {
    if (load.state === "not-found" || load.state === "failed") {
      return (
        <AdminNotice tone="error" live>
          <strong className="block">{load.state === "not-found" ? "Product not found." : "Product could not be loaded."}</strong>
          <span>{load.state === "not-found" ? "It may have been deleted, or the link is out of date." : load.message}</span>
          <span className="flex flex-wrap gap-2 mt-3">
            {load.state === "failed" && (
              <button type="button" className="btn btn-secondary text-xs" onClick={() => { setLoad({ state: "loading" }); setReloadKey((key) => key + 1); }}>Retry</button>
            )}
            <Link className="btn btn-secondary text-xs" href="/admin/products">Back to products</Link>
          </span>
        </AdminNotice>
      );
    }
    return <AdminLoadingState label="Loading product…" />;
  }
  const loadedProduct = product;
  const saleDatesEditable = productSales.datesEditable;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    setSaving(true);

    const values = new FormData(event.currentTarget);
    // Disabled fields aren't in the form data; send their current values unchanged.
    const copy = (name: "nameFi" | "nameEn" | "descriptionFi" | "descriptionEn") => canEditCopy ? String(values.get(name)).trim() : loadedProduct[name];
    const own = <T,>(value: T, current: T) => canEditProduct ? value : current;
    const payload = {
      code: own(String(values.get("code")).trim().toUpperCase(), loadedProduct.code),
      slug: own(String(values.get("slug")).trim().toLowerCase(), loadedProduct.slug),
      nameFi: copy("nameFi"),
      nameEn: copy("nameEn"),
      descriptionFi: copy("descriptionFi"),
      descriptionEn: copy("descriptionEn"),
      // Left out while harvests set the dates, so the server keeps the stored ones.
      ...(saleDatesEditable ? {
        availableFrom: own(values.get("availableFrom"), loadedProduct.availableFrom),
        availableThrough: own(values.get("availableThrough"), loadedProduct.availableThrough),
      } : {}),
      active: own(values.get("active") === "on", loadedProduct.active),
      showOnHomepage: own(values.get("showOnHomepage") === "on", loadedProduct.showOnHomepage),
      showOnReserve: own(values.get("showOnReserve") === "on", loadedProduct.showOnReserve),
    };

    const response = await fetch(`/api/admin/products/${loadedProduct.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "update", product: payload }),
    });

    const body = await response.json();
    setSaving(false);

    if (!response.ok) {
      return setError(body.message ?? body.code ?? "Product could not be updated.");
    }

    setMessage("Product updated successfully.");
    router.push(`/admin/products/${loadedProduct.id}`);
    router.refresh();
  }

  return (
    <section className="product-edit-workspace pb-10 max-w-4xl flex flex-col gap-4">
      {message && <AdminNotice tone="success" live>{message}</AdminNotice>}
      {error && <AdminNotice tone="error" live>{error}</AdminNotice>}

      {/* CHANGE IMPACT PREVIEW WARNING */}
      <div className="card p-4 bg-amber-50/60 border-amber-200 text-amber-900 flex flex-col gap-1">
        <div className="flex items-center gap-2 font-bold text-sm">
          <span>⚠️ Change Impact Preview</span>
        </div>
        <p className="text-xs text-amber-800 leading-relaxed">
          This product is currently linked to <strong>{productImpact.activeOrders} active order(s)</strong> and{" "}
          <strong>{productImpact.availabilityRows} planned harvest availability row(s)</strong>.{saleDatesEditable ? " Sale dates cannot leave out active orders or reserved capacity." : " Changes here do not touch its harvests."}
        </p>
      </div>

      <form className="card p-5 md:p-6 grid gap-6" onSubmit={(event) => void save(event)}>
        <div>
          <p className="eyebrow">EDIT PRODUCT</p>
          <h1 className="text-xl font-bold tracking-tight text-ink">Edit {product.nameFi}</h1>
          <p className="text-xs muted">Update product codes, descriptions and publishing channels.</p>
        </div>

        {/* 1. PRODUCT IDENTITY */}
        <section className="grid gap-4 border-t border-line pt-4">
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted">1. Identity &amp; Codes</h2>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="field">
              <span>Product code</span>
              <input name="code" defaultValue={product.code} required disabled={!canEditProduct} className="uppercase font-medium" />
            </label>

            <label className="field">
              <span>URL Slug</span>
              <input name="slug" defaultValue={product.slug} required disabled={!canEditProduct} className="font-medium" />
            </label>

            <label className="field">
              <span>Finnish name</span>
              <input name="nameFi" defaultValue={product.nameFi} required disabled={!canEditCopy} />
            </label>

            <label className="field">
              <span>English name</span>
              <input name="nameEn" defaultValue={product.nameEn} required disabled={!canEditCopy} />
            </label>
          </div>
        </section>

        {/* 2. DATES & CHANNELS */}
        <section className="grid gap-4 border-t border-line pt-4">
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted">2. {saleDatesEditable ? "Sale dates & publishing" : "Harvest dates & publishing"}</h2>
          {saleDatesEditable ? <div className="grid gap-3 md:grid-cols-2">
            <label className="field">
              <span>Sale dates from</span>
              <input name="availableFrom" type="date" defaultValue={product.availableFrom} required disabled={!canEditProduct} onClick={(e) => e.currentTarget.showPicker?.()} />
            </label>

            <label className="field">
              <span>Sale dates through</span>
              <input name="availableThrough" type="date" defaultValue={product.availableThrough} required disabled={!canEditProduct} onClick={(e) => e.currentTarget.showPicker?.()} />
            </label>
          </div> : <p className="text-sm">{saleDatesText(productSales)}. <Link className="underline" href={`/admin/products?product=${loadedProduct.id}&tab=channels`}>Change harvests</Link></p>}

          <div className="flex flex-wrap items-center gap-6 p-3 bg-surface-muted rounded-xl border border-line">
            <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
              <input name="active" type="checkbox" defaultChecked={product.active} disabled={!canEditProduct} />
              <span>Product Active</span>
            </label>

            <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
              <input name="showOnHomepage" type="checkbox" defaultChecked={product.showOnHomepage} disabled={!canEditProduct} />
              <span>🌐 Storefront Visibility</span>
            </label>

            <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
              <input name="showOnReserve" type="checkbox" defaultChecked={product.showOnReserve} disabled={!canEditProduct} />
              <span>📝 Reserve Portal Visibility</span>
            </label>
          </div>
        </section>

        {/* 3. DESCRIPTIONS */}
        <section className="grid gap-4 border-t border-line pt-4">
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted">3. Storefront Copy</h2>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="field">
              <span>Finnish description</span>
              <textarea name="descriptionFi" defaultValue={product.descriptionFi} rows={4} disabled={!canEditCopy} />
            </label>

            <label className="field">
              <span>English description</span>
              <textarea name="descriptionEn" defaultValue={product.descriptionEn} rows={4} disabled={!canEditCopy} />
            </label>
          </div>
        </section>

        <div className="profile-actions border-t border-line pt-4 justify-end gap-3">
          <button className="btn btn-secondary" type="button" onClick={() => router.back()}>
            Cancel
          </button>
          <button className="btn" type="submit" disabled={saving}>
            {saving ? "Saving changes…" : "Save product"}
          </button>
        </div>
      </form>
    </section>
  );
}
