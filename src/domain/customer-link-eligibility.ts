export function isCustomerLinkEligible<T extends { mobile: string | null }>(customer: T | undefined): customer is T {
  return Boolean(customer && !customer.mobile?.startsWith("ANONYMIZED-"));
}
