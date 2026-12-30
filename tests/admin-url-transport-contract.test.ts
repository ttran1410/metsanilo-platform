import { describe, expect, it } from "vitest";
import { REVIEWS_ADDRESS } from "@/app/admin/reviews/url-state";
import { serializeAdminListAddress } from "@/app/admin/shared/use-admin-list";

describe("Admin application URL transport contract", () => {
  it("never serializes Next's _rsc transport parameter", () => {
    const current = new URLSearchParams("_rsc=transport&created=record-1");
    const result = serializeAdminListAddress(current, { view: "all", q: "", filters: { verified: "", rating: "" }, sort: "", page: 1, pageSize: 25, open: "" }, REVIEWS_ADDRESS);
    expect(result.has("_rsc")).toBe(false);
  });
});
