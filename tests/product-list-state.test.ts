import { describe, expect, it } from "vitest";
import { resolveProductListState } from "@/app/admin/products/product-list-state";

describe("product list query state", () => {
  it("hides rows from a previous query while the current query is loading", () => {
    expect(resolveProductListState("new-query", {
      key: "previous-query",
      status: "ready",
    }, ["previous product"])).toEqual({
      status: "loading",
      products: [],
    });
  });

  it("keeps previous rows hidden when the current query fails", () => {
    expect(resolveProductListState("current-query", {
      key: "current-query",
      status: "error",
      error: "Request failed",
    }, ["previous product"])).toEqual({
      status: "error",
      products: [],
      error: "Request failed",
    });
  });

  it("returns rows only after the current query succeeds", () => {
    const products = ["current product"];
    expect(resolveProductListState("current-query", {
      key: "current-query",
      status: "ready",
    }, products)).toEqual({
      status: "ready",
      products,
    });
  });
});
