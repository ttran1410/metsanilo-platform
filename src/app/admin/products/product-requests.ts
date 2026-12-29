import { useEffect } from "react";
import type { SettingsConflict } from "@/domain/settings-conflict";
import { orderMoment } from "../orders/list/order-presentation";
import { AdminRequestError, adminRequest } from "../shared/admin-response";
import type { ProductDetail, ProductItem, ProductPackage } from "./product-presentation";

export const productPath = (id: string) => `/api/admin/products/${encodeURIComponent(id)}`;
const packagePath = (id: string) => `/api/admin/packages/${encodeURIComponent(id)}`;
const send = <Answer = unknown>(path: string, method: string, body?: unknown) => adminRequest<Answer>(path, { method, ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });

export type PackageValues = Pick<ProductPackage, "labelFi" | "labelEn" | "volumeMl" | "priceCents">;
type Fields = Record<string, unknown>;

export const loadProduct = (id: string) => adminRequest<ProductDetail>(productPath(id), { cache: "no-store" });
export const createProduct = (names: { nameFi: string; nameEn: string }, first: PackageValues) => send<ProductItem>("/api/admin/products", "POST", { ...names, packages: [first] });
/** `expected` holds what the page loaded for these fields, so a colleague's change is never overwritten (#726). */
export const saveProduct = (id: string, product: Fields, expected: Fields) => send<ProductItem>(productPath(id), "PATCH", { action: "update", product, expected });
export const setProductActive = (id: string, active: boolean) => send(productPath(id), "PATCH", { action: "active", active });
export const deleteProduct = (id: string) => send(productPath(id), "DELETE");
export const moveProduct = (productId: string, direction: "up" | "down") => send<{ moved: boolean }>("/api/admin/products", "PATCH", { action: "move", productId, direction });

export const createPackage = (productId: string, values: PackageValues) => send(`${productPath(productId)}/packages`, "POST", values);
export const savePackage = (id: string, values: Fields, expected: Fields) => send(packagePath(id), "PATCH", { action: "update", package: values, expected });
export const offerPackageFirst = (id: string) => send(packagePath(id), "PATCH", { action: "default" });
export const deletePackage = (id: string) => send(packagePath(id), "DELETE");
export const reorderPackages = (productId: string, packageIds: string[]) => send(`${productPath(productId)}/packages`, "PATCH", { packageIds });

export type ProductFailure = { title: string; text: string; code?: string; /** No usable answer came, so it may have been saved. */ unknown?: boolean; fields?: Record<string, string>; conflict?: SettingsConflict; detail?: unknown };
/** `title` says what did not happen, such as "Not saved." */
export function productFailure(error: unknown, title: string): ProductFailure {
  if (!(error instanceof AdminRequestError) || error.status >= 500 || !error.code) return { title: "We could not reach the shop.", text: "It is not known if the change was saved. Check before you try again.", unknown: true };
  const { code, message, fieldErrors, detail } = error;
  return {
    title, text: `${message.replace(/\.$/, "")}.`, code, detail,
    // A field of a list or of the command comes with its path, such as `packages.0.labelFi`.
    ...(fieldErrors && { fields: Object.fromEntries(Object.entries(fieldErrors).map(([path, text]) => [path.split(".").at(-1)!, text])) }),
    ...(code === "STALE_VERSION" && { conflict: { changedFields: [], updatedBy: null, updatedAt: null, ...(detail as Partial<SettingsConflict>) } }),
  };
}
export function conflictText({ changedFields, updatedBy, updatedAt }: SettingsConflict, labels: Record<string, string>) {
  return `${updatedBy ?? "Somebody else"} changed ${changedFields.map((field) => labels[field] ?? field).join(", ") || "the same fields"}${updatedAt ? ` (${orderMoment(updatedAt)})` : ""}.`;
}

const UPDATED = "metsanilo:products-updated";
/** Tells the open page and the count in the menu that a product changed. */
export const productsChanged = () => window.dispatchEvent(new Event(UPDATED));
export function useProductsChanged(reload: () => void) {
  useEffect(() => {
    window.addEventListener(UPDATED, reload);
    return () => window.removeEventListener(UPDATED, reload);
  }, [reload]);
}
