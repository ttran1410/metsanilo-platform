import { describe, expect, it } from "vitest";
import { REVIEWS_ADDRESS, reviewsRequestPath } from "@/app/admin/reviews/url-state";
import { parseAdminListAddress, serializeAdminListAddress } from "@/app/admin/shared/use-admin-list";

const parse = (query: string) => parseAdminListAddress(new URLSearchParams(query), REVIEWS_ADDRESS);
const defaults = { view: "pending", q: "", filters: { rating: "", verified: "" }, sort: "", page: 1, pageSize: 25, open: "" };

describe("Reviews list address", () => {
  it("reads view, search, filter, page, rows and the open review", () => {
    expect(parse("status=featured&q=berry&rating=4&page=3&pageSize=100&open=r-1")).toEqual({ view: "featured", q: "berry", filters: { rating: "4", verified: "" }, sort: "", page: 3, pageSize: 100, open: "r-1" });
  });

  it.each(["", "status=unknown&rating=6&page=0&pageSize=20", "page=1.5&pageSize=1000", "page=10001&page=x"])("falls back to the defaults for %j", (query) => {
    expect(parse(query)).toEqual(defaults);
  });

  it("keeps parameters of others and leaves defaults out", () => {
    const next = serializeAdminListAddress(new URLSearchParams("created=r-1&status=all&rating=2&page=4&pageSize=50&open=r-9"), { ...parse(""), pageSize: 50 }, REVIEWS_ADDRESS);
    expect(next.toString()).toBe("created=r-1&pageSize=50");
  });

  it.each([
    ["", { status: "PENDING,PENDING_CONFIRMATION" }],
    ["status=approved", { status: "APPROVED" }],
    ["status=featured&rating=5", { status: "APPROVED", featured: "true", rating: "5" }],
    ["status=rejected&verified=false", { status: "REJECTED", verified: "false" }],
    ["status=all", {}],
  ])("asks the server for the rows of %j", (query, expected) => {
    const params = new URL(reviewsRequestPath(parse(query)), "http://localhost").searchParams;
    expect(Object.fromEntries(params)).toEqual({ q: "", page: "1", pageSize: "25", ...expected });
  });
});
