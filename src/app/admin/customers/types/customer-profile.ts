import type { CustomerDataEnd } from "@/domain/customer-data-periods";
import type { DuplicateReason } from "@/domain/customer-duplicates";
import type { CustomerLevelRule } from "@/domain/customer-levels";
import type { CustomerLink } from "@/domain/order-links";
import type { ShownConversation } from "@/domain/inbox/conversation-orders";
import type { OrderStatus } from "@/domain/order-transitions";
import type { CustomerRow } from "./customer-row";

export type OrderItem = { id: string; publicReference: string; /** The name on the order. Empty when the customer was erased. */ customerName: string; productId: string; productNameFi: string; productNameEn: string; packageLabelFi: string; packageLabelEn: string; status: OrderStatus; fulfillmentDate: string; fulfillmentMethod: "PICKUP" | "DELIVERY"; volumeMl: number; finalTotalCents: number | null; itemSubtotalCents: number; createdAt: string };
export type ReviewItem = { id: string; rating: number; originalText: string; displayText: string | null; status: "PENDING" | "PENDING_CONFIRMATION" | "APPROVED" | "REJECTED" | "HIDDEN" | "ARCHIVED"; featured: boolean; verifiedBuyer: boolean; orderId: string | null; sellerReplyText: string | null; sellerRepliedAt: string | null; createdAt: string };
/** `sharedSeasonId` and the season fields are null for orders that count towards no season. */
export type SeasonTimelineGroup = { sharedSeasonId: string | null; nameFi: string | null; nameEn: string | null; startDate: string | null; endDate: string | null; archivedAt: string | null; orderCount: number; fulfilledMl: number; orders: OrderItem[] };
export type CustomerMetrics = NonNullable<CustomerRow["metrics"]>;
export type CustomerProfile = {
  customer: CustomerRow;
  /** The personal data was erased. */
  anonymized: boolean;
  levelRule: CustomerLevelRule;
  /** Reviews that lose their name when the customer is erased. */
  erasableReviewCount: number;
  /** Only with `customers.retention.manage`. Null for an erased customer, and while an order is open. */
  dataEnd?: CustomerDataEnd | null;
  /** The link of each order only with `orders.read` (#1217). */
  orders: Array<OrderItem & { customerLink?: CustomerLink }>;
  /** Only with `reviews.read`. */
  reviews?: ReviewItem[];
  /** Only with `inbox.read` (#1204). */
  conversations?: ShownConversation[];
  /** The places in line that an erase deletes, and how many have a number the customer does not. Only for somebody who may erase (#1207). */
  erasablePlaces?: { all: number; otherNumber: number };
  /** The conversations that an erase deletes. For everybody who may erase, also without `inbox.read`: it is only a number (#1401). */
  erasableConversationCount?: number;
  /** The private order links that an erase deletes. For everybody who may erase, also without `orders.read` (#1479). */
  erasableOrderLinkCount?: number;
  timelineBySeason: SeasonTimelineGroup[];
  /** `actorName` is null for the customer, automation and people whose account is gone. */
  audit: Array<{ id: string; action: string; actor: string; actorName: string | null; detailsJson: string; createdAt: string }>;
  metrics: CustomerMetrics;
  identityConflicts: Array<Pick<CustomerRow, "id" | "name"> & { reasons: DuplicateReason[] }>;
};
