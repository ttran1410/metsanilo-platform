import { describe, expect, it } from "vitest";
import { resolveProductListState } from "@/app/admin/products/product-list-state";

describe("product list query state", () => {
  it("hides rows from a previous query while the current query is loading", () => {
    expect(resolveProductListState("new-query", {
      key: "previous-query",
      status: "ready",
      loadedQueryKey: "previous-query",
    }, ["previous product"])).toEqual({
      status: "loading",
      products: [],
      stale: false,
    });
  });

  it("hides rows from a previous query once the new query result exists", () => {
    expect(resolveProductListState("new-query", {
      key: "new-query",
      status: "loading",
      loadedQueryKey: "previous-query",
    }, ["previous product"])).toEqual({
      status: "loading",
      products: [],
      stale: false,
    });
  });

  it("keeps the last loaded rows as stale while the same query refreshes", () => {
    expect(resolveProductListState("current-query", {
      key: "current-query",
      status: "loading",
      loadedQueryKey: "current-query",
    }, ["current product"])).toEqual({
      status: "loading",
      products: ["current product"],
      stale: true,
    });
  });

  it("keeps the last loaded rows as stale when the same query fails", () => {
    expect(resolveProductListState("current-query", {
      key: "current-query",
      status: "error",
      loadedQueryKey: "current-query",
      error: "Request failed",
    }, ["current product"])).toEqual({
      status: "error",
      products: ["current product"],
      stale: true,
      error: "Request failed",
    });
  });

  it("reports unavailable without stale rows when the first request fails", () => {
    expect(resolveProductListState("current-query", {
      key: "current-query",
      status: "error",
      loadedQueryKey: null,
      error: "Request failed",
    }, [])).toEqual({
      status: "error",
      products: [],
      stale: false,
      error: "Request failed",
    });
  });

  it("returns rows only after the current query succeeds", () => {
    const products = ["current product"];
    expect(resolveProductListState("current-query", {
      key: "current-query",
      status: "ready",
      loadedQueryKey: "current-query",
    }, products)).toEqual({
      status: "ready",
      products,
      stale: false,
    });
  });
});
