export type ProductListRequestResult = {
  key: string;
  status: "loading" | "ready" | "error";
  error?: string;
  loadedQueryKey?: string | null;
};

export type ProductListState<T> = {
  status: "loading" | "ready" | "error";
  products: T[];
  stale: boolean;
  error?: string;
};

export function resolveProductListState<T>(
  requestKey: string,
  result: ProductListRequestResult | null,
  previousProducts: T[],
): ProductListState<T> {
  if (!result || result.key !== requestKey) {
    return { status: "loading", products: [], stale: false };
  }
  const keepPrevious = result.loadedQueryKey === requestKey && previousProducts.length > 0;
  if (result.status === "loading") {
    return { status: "loading", products: keepPrevious ? previousProducts : [], stale: keepPrevious };
  }
  if (result.status === "error") {
    return {
      status: "error",
      products: keepPrevious ? previousProducts : [],
      stale: keepPrevious,
      error: result.error,
    };
  }
  return { status: "ready", products: previousProducts, stale: false };
}
