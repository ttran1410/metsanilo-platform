import type { orders } from "@/db/schema";

export type AdminOrder = typeof orders.$inferSelect & {
  pendingIdentityReview?: boolean;
  paidCents?: number;
  refundedCents?: number;
  outstandingCents?: number | null;
  paymentStatus?: string;
  archived?: boolean;
  archivedAt?: string | null;
  archivedBy?: string | null;
};
