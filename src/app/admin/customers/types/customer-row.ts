import type { CustomerDataEnd } from "@/domain/customer-data-periods";

export type CustomerRow = {
  id: string; name: string;
  /** Other people who order as this customer. Not in the answer to a change. */
  secondNames?: string[];
  mobile: string | null; email?: string | null;
  streetAddress?: string | null; postalCode?: string | null; city?: string | null;
  preferredFulfillmentMethod?: "PICKUP" | "DELIVERY" | null; preferredLanguage?: "fi" | "en" | null;
  version?: number; consentVersion?: number;
  marketingConsent: boolean; marketingConsentStatus: string; marketingConsentAt?: string | null;
  marketingConsentSource?: string | null; marketingConsentUpdatedBy?: string | null; notes?: string | null;
  facebookProfile?: string | null; contactConfirmationExpiresAt?: string | null; contactConfirmedAt?: string | null;
  contactConfirmationChannel?: string | null; retentionHoldUntil?: string | null;
  retentionHoldReason?: string | null; updatedAt: string;
  /** In the list only: the customers that share a contact with this one. */
  duplicate?: { pairedWith: string[]; reasons: Array<"PHONE" | "EMAIL" | "FACEBOOK"> } | null;
  /** In the list only, with `customers.retention.manage`. Null for an erased customer, and while an order is open or they wait in line. */
  dataEnd?: CustomerDataEnd | null;
  metrics?: { totalOrders: number; completedOrders: number; noShowCount: number; lifetimeLitres: number; totalSpendCents: number; lastFulfillmentDate: string | null; level: "VIP" | "REGULAR" | null; preferredMethod: "PICKUP" | "DELIVERY"; reviewCount?: number; averageRating?: number | null; primaryAddress?: string | null };
};
