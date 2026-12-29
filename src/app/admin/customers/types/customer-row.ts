export type CustomerRow = {
  id: string; name: string; mobile: string | null; email?: string | null; matchStatus: string;
  streetAddress?: string | null; postalCode?: string | null; city?: string | null;
  preferredFulfillmentMethod?: "PICKUP" | "DELIVERY" | null; preferredLanguage?: "fi" | "en" | null;
  version?: number; consentVersion?: number;
  marketingConsent: boolean; marketingConsentStatus: string; marketingConsentAt?: string | null;
  marketingConsentSource?: string | null; marketingConsentUpdatedBy?: string | null; notes?: string | null;
  facebookProfile?: string | null; contactConfirmationExpiresAt?: string | null; contactConfirmedAt?: string | null;
  contactConfirmedBy?: string | null; contactConfirmationChannel?: string | null; retentionHoldUntil?: string | null;
  retentionHoldReason?: string | null; updatedAt: string;
  /** In the list only: the customers that share a contact with this one. */
  duplicate?: { pairedWith: string[]; reasons: Array<"PHONE" | "EMAIL" | "FACEBOOK"> } | null;
  metrics?: { totalOrders: number; completedOrders: number; noShowCount: number; reliabilityRatePercent: number; lifetimeLitres: number; totalSpendCents: number; lastFulfillmentDate: string | null; level: "VIP" | "REGULAR" | null; preferredMethod: "PICKUP" | "DELIVERY"; reviewCount?: number; averageRating?: number | null; primaryAddress?: string | null };
};
