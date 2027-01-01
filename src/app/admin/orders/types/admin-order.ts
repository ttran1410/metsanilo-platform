import type { orders } from "@/db/schema";

export type AdminOrder = Omit<typeof orders.$inferSelect, "deliveryOriginSnapshotJson"> & {
  pendingIdentityReview?: boolean;
  paidCents?: number;
  refundedCents?: number;
  outstandingCents?: number | null;
  /** What the customer paid too much, after the order got smaller or cheaper (#600). */
  toReturnCents?: number;
  paymentStatus?: string;
  /** Only without payment access, when an unpaid order can be sent out or handed over now (#924). */
  handoverUnpaid?: boolean;
  archived?: boolean;
  archivedAt?: string | null;
  archivedBy?: string | null;
};
