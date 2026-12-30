import type { orders, products } from "@/db/schema";

export type AdminOrder = typeof orders.$inferSelect & {
  pendingIdentityReview?: boolean;
  /** In lists, for screens that do not know the products. */
  productColor?: typeof products.$inferSelect["color"];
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
