import type { orders } from "@/db/schema";
import type { CustomerLink } from "@/domain/order-links";
import type { ShownConversation } from "@/domain/inbox/conversation-orders";
import type { WaitingQuestion } from "@/domain/order-customer-identity-review";

export type OrderDetailOrder = Omit<typeof orders.$inferSelect, "deliveryOriginSnapshotJson"> & { paidCents?: number; outstandingCents?: number | null; paymentStatus?: string; pendingIdentityReview?: boolean };
/** `actorName` is null for the customer, automation and people whose account is gone (#946). */
type By = { actor: string; actorName?: string | null };
/** The answer of `GET /api/admin/orders/{id}`. */
export type OrderDetail = {
  order: OrderDetailOrder;
  notes: Array<By & { id: string; body: string; createdAt: string }>;
  audit: Array<By & { id: string; action: string; createdAt: string; detailsJson: string }>;
  identityReview?: { reason: string; candidateIdsJson: string };
  /** The private link to the order, and its review (#1217). */
  customerLink: CustomerLink;
  /** The linked conversations. Left out without `inbox.read` (#1204). */
  conversations?: ShownConversation[];
  /** What a website order waits for, for those who may confirm it (#1177). */
  whoOrders?: WaitingQuestion;
  /** The customer's own name when the order has another one. Left out without `customers.read`. */
  savedUnder?: string;
  /** The customer ticked the box for offers, and is not on the offers list. Left out without `customers.read` (#1499). */
  wantsOffers?: boolean;
  /** Whose the order was and is, by id, for the activity. Left out without `customers.read` (#1178). */
  customerNames?: Record<string, string>;
  /** The shop's refund window setting; 0 is off (#654). */
  refundWindowDays?: number;
  /** `payments` and `paymentSummary` are left out without payment access (#455). */
  payments?: Array<{ id: string; amountCents: number; method: string; kind: string; recordedAt: string }>;
  paymentSummary?: { paidCents: number; refundedCents: number; outstandingCents: number; toReturnCents: number; status: string };
  /** Only without payment access, when an unpaid order can be sent out or handed over now (#924). */
  handoverUnpaid?: boolean;
  /** The enabled methods (#926). */
  paymentMethods?: string[];
  /** Left out without `customers.read`, and when the order has no profile. */
  customerHistory?: { ordersBefore: number; usually: "PICKUP" | "DELIVERY" | null };
};
