import type { orders } from "@/db/schema";

export type AdminOrder = Omit<typeof orders.$inferSelect, "deliveryOriginSnapshotJson"> & {
  pendingIdentityReview?: boolean;
  paidCents?: number;
  refundedCents?: number;
  outstandingCents?: number | null;
  paymentStatus?: string;
  /** Only without payment access, when an unpaid order can be sent out or handed over now (#924). */
  handoverUnpaid?: boolean;
  archived?: boolean;
  archivedAt?: string | null;
  archivedBy?: string | null;
};
