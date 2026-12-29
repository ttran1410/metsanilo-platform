import type { ProductView } from "@/domain/admin-search";
import type { AdminListAddress } from "../shared/use-admin-list";

const views = ["all", "selling", "needs_work", "archived"] as const satisfies readonly ProductView[];
export type ProductFilter = "seasonId";
type ProductsAddress = AdminListAddress<ProductView, ProductFilter>;

export const PRODUCTS_ADDRESS = { views, filters: { seasonId: /^[\w-]{1,100}$/ } };

export function productsRequestPath({ view, q, filters, page, pageSize }: ProductsAddress) {
  const values: Record<string, string> = { view, q: q.trim(), seasonId: filters.seasonId, page: page > 1 ? String(page) : "", pageSize: String(pageSize) };
  return `/api/admin/products?${new URLSearchParams(Object.entries(values).filter(([, value]) => value))}`;
}

export const PRODUCT_SECTIONS = ["text", "packages", "photos", "harvest", "visibility"] as const;
export type ProductSection = (typeof PRODUCT_SECTIONS)[number];

export const parseProductSection = (section: string | null): ProductSection => PRODUCT_SECTIONS.find((known) => known === section) ?? "text";
export const productUrl = (id: string, section: ProductSection = "text") => `/admin/products/${encodeURIComponent(id)}${section === "text" ? "" : `?section=${section}`}`;

const MOVED_TABS: Record<string, ProductSection> = { packages: "packages", media: "photos", channels: "harvest" };

/** Where an address of the list before #952 leads now, or null when it needs no change. */
export function movedProductsUrl(params: Record<string, string | string[] | undefined>) {
  const { product, tab, status, q } = params;
  if (typeof product === "string" && product) return productUrl(product, typeof tab === "string" ? MOVED_TABS[tab] : undefined);
  if (status === undefined) return null;
  const next = new URLSearchParams({ ...(status === "archived" && { view: "archived" }), ...(typeof q === "string" && q && { q }) });
  return `/admin/products${next.size ? `?${next}` : ""}`;
}
