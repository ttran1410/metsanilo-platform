import { describe, expect, it } from "vitest";
import { bulkModerateAdminReviews, replyAdminToReview } from "@/domain/admin-review-actions";

const context = {
  actor: { id: "admin", shopId: "shop-other", role: "ADMIN" as const },
  shop: { id: "shop-main" },
};

describe("Admin Reviews action contract", () => {
  it("rejects bulk moderation with a mismatched tenant", async () => {
    await expect(bulkModerateAdminReviews({} as never, context, {
      reviews: [{ id: "review-1", expectedUpdatedAt: "2026-08-01T10:00:00.000Z" }], status: "APPROVED",
    })).rejects.toThrow("Admin action context shop mismatch");
  });

  it("rejects seller replies with a mismatched tenant", async () => {
    await expect(replyAdminToReview({} as never, context, {
      id: "review-1", expectedUpdatedAt: "2026-08-01T10:00:00.000Z", replyText: "Thank you",
    })).rejects.toThrow("Admin action context shop mismatch");
  });
});
