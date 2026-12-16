export type ProductListRequestResult = { key: string; status: "ready" | "error"; error?: string };

export function resolveProductListState<T>(
  requestKey: string,
  result: ProductListRequestResult | null,
  previousProducts: T[],
) {
  if (!result || result.key !== requestKey) return { status: "loading" as const, products: [] as T[] };
  if (result.status === "error") return { status: "error" as const, products: [] as T[], error: result.error };
  return { status: "ready" as const, products: previousProducts };
}
