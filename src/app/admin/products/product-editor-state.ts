import type { ProductRow } from "./products-workspace";

export function resolveSelectedProductRow(
  products: ProductRow[],
  selectedId: string,
  previousRow?: ProductRow,
): ProductRow | undefined {
  const row = products.find((product) => product.product.id === selectedId);
  if (row) return row;
  if (selectedId) return previousRow?.product.id === selectedId ? previousRow : undefined;
  return previousRow ?? products[0];
}

export type ProductEditorValues = {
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

export function getProductEditorHydration(
  currentProductId: string | null,
  row: ProductRow,
  force = false,
): { productId: string; values: ProductEditorValues } | null {
  if (!force && currentProductId === row.product.id) return null;

  return {
    productId: row.product.id,
    values: {
      code: row.product.code,
      slug: row.product.slug,
      nameFi: row.product.nameFi,
      nameEn: row.product.nameEn,
      descriptionFi: row.product.descriptionFi ?? "",
      descriptionEn: row.product.descriptionEn ?? "",
      availableFrom: row.product.availableFrom,
      availableThrough: row.product.availableThrough,
      active: row.product.active,
      showOnHomepage: row.product.showOnHomepage,
      showOnReserve: row.product.showOnReserve,
    },
  };
}

export function createProductUpdates(
  setProductsList: React.Dispatch<React.SetStateAction<ProductRow[]>>,
  setSnapshot: React.Dispatch<React.SetStateAction<ProductRow | undefined>>,
) {
  function applyProduct(row: ProductRow) {
    const id = row.product.id;
    setProductsList((rows) => rows.map((item) => item.product.id === id ? row : item));
    setSnapshot((current) => current?.product.id === id ? row : current);
  }

  async function refreshProduct(id: string) {
    const response = await fetch(`/api/admin/products/${encodeURIComponent(id)}`, { cache: "no-store" });
    if (!response.ok) throw new Error("Product unavailable");
    const { data } = await response.json();
    if (data?.product?.id !== id) throw new Error("Product unavailable");
    applyProduct(data);
    return data as ProductRow;
  }

  return { applyProduct, refreshProduct };
}
