import type { orders } from "@/db/schema";

export type OrderDetailOrder = typeof orders.$inferSelect & { paidCents?: number; outstandingCents?: number | null; paymentStatus?: string; pendingIdentityReview?: boolean };
export type OrderDetail = {
  order: OrderDetailOrder;
  notes: Array<{ id: string; body: string; actor: string; createdAt: string }>;
  audit: Array<{ id: string; action: string; actor: string; createdAt: string }>;
  identityReview?: { reason: string; candidateIdsJson: string };
  /** Left out without payment access (#455). */
  paymentSummary?: { paidCents: number; refundedCents: number; outstandingCents: number; status: string };
};
