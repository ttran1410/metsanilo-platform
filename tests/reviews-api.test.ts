import { describe, expect, it, vi } from "vitest";

vi.mock("@/db/client", () => ({ db: () => ({}) }));
vi.mock("@/domain/reviews", () => ({
  getReviewsVisibility: vi.fn(async () => false),
  getReviewRollup: vi.fn(),
  listPublishedReviews: vi.fn(),
  createPublicReview: vi.fn(),
}));

describe("public reviews API", () => {
  it("returns an empty rollup without a fabricated rating when reviews are hidden", async () => {
    const { GET } = await import("@/app/api/public/reviews/route");
    const response = await GET(new Request("http://localhost/api/public/reviews?locale=fi"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data).toMatchObject({
      reviews: [],
      rollup: { ratingAvg: 0, reviewCount: 0 },
    });
    expect(body.correlationId).toBeTruthy();
  });
});
