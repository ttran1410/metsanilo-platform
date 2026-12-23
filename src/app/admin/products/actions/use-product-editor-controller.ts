"use client";

import { useState } from "react";
import { updateProduct } from "./product-admin-actions";
import type { ProductRow } from "../products-workspace";

type ProductEditorValues = {
  code: string;
  slug: string;
  nameFi: string;
  nameEn: string;
  descriptionFi: string;
  descriptionEn: string;
  /** Undefined while harvests set the dates; the server then keeps the stored ones. */
  availableFrom?: string;
  availableThrough?: string;
  active: boolean;
  showOnHomepage: boolean;
  showOnReserve: boolean;
};

export function useProductEditorController({ selectedRow, values, applyProduct, setError, setMessage }: {
  selectedRow: ProductRow | undefined;
  values: ProductEditorValues;
  applyProduct: (row: ProductRow) => void;
  setError: (message: string) => void;
  setMessage: (message: string) => void;
}) {
  const [saving, setSaving] = useState(false);

  async function handleSaveChanges() {
    if (!selectedRow || saving) return;
    setSaving(true);
    setError("");
    setMessage("");
    const payload = {
      ...values,
      code: values.code.trim().toUpperCase(),
      slug: values.slug.trim().toLowerCase(),
      nameFi: values.nameFi.trim(),
      nameEn: values.nameEn.trim(),
      descriptionFi: values.descriptionFi.trim(),
      descriptionEn: values.descriptionEn.trim(),
    };
    try {
      const result = await updateProduct(selectedRow.product.id, payload);
      if (!result.ok) return setError(result.message ?? result.code ?? "Could not save product changes.");
      applyProduct(result.data as ProductRow);
      setMessage(`Saved changes for ${payload.nameFi}.`);
    } catch {
      setError("Network error while saving product changes.");
    } finally {
      setSaving(false);
    }
  }

  return { saving, handleSaveChanges };
}
