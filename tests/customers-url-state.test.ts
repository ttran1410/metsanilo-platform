import { describe, expect, it } from "vitest";
import { applyCustomersUrlState, parseCustomersUrlState, serializeCustomersUrlState } from "@/app/admin/customers/url-state";

describe("Customers URL state", () => {
  it("parses selection, filters, sort, presentation and paging state", () => {
    expect(parseCustomersUrlState(new URLSearchParams("customer=c-1&q=berry&filter=vip&sort=spend_desc&view=table&page=3&limit=50"))).toEqual({
      selectedId: "c-1", searchQuery: "berry", filterChip: "vip", sortMode: "spend_desc", workspaceView: "table", page: 3, limit: 50,
    });
  });

  it("falls back safely for unsupported values", () => {
    expect(parseCustomersUrlState(new URLSearchParams("filter=unknown&sort=bad&view=kanban&page=0&limit=7"))).toEqual({
      selectedId: "", searchQuery: "", filterChip: "all", sortMode: "recent", workspaceView: "split", page: 1, limit: 20,
    });
    expect(parseCustomersUrlState(new URLSearchParams("page=2.5&limit=abc"))).toMatchObject({ page: 1, limit: 20 });
  });

  it("preserves unrelated params and removes canonical defaults", () => {
    const next = serializeCustomersUrlState(new URLSearchParams("created=c-1&notice=saved&page=4&limit=50"), {
      selectedId: "", searchQuery: "", filterChip: "all", sortMode: "recent", workspaceView: "split", page: 1, limit: 20,
    });
    expect(next.get("created")).toBe("c-1");
    expect(next.get("notice")).toBe("saved");
    expect(next.has("filter")).toBe(false);
    expect(next.has("page")).toBe(false);
    expect(next.has("limit")).toBe(false);
  });

  it("serializes a non-default page and page size", () => {
    const next = serializeCustomersUrlState(new URLSearchParams(), {
      selectedId: "", searchQuery: "", filterChip: "all", sortMode: "recent", workspaceView: "split", page: 2, limit: 100,
    });
    expect(next.toString()).toBe("page=2&limit=100");
  });

  it("applies a partial change on top of the current URL and reports no-ops", () => {
    const current = new URLSearchParams("q=berry&page=3&limit=50&customer=c-1");
    expect(applyCustomersUrlState(current, { filterChip: "vip", page: 1 })?.toString()).toBe("q=berry&limit=50&customer=c-1&filter=vip");
    expect(applyCustomersUrlState(current, { page: 3 })).toBeNull();
    expect(applyCustomersUrlState(new URLSearchParams("_rsc=abc&page=2"), { page: 2 })).toBeNull();
  });
});
