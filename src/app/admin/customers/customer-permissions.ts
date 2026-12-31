import { hasAdminPermission } from "../portal-auth";
import type { CustomerPermissions } from "./customer-presentation";

/** For the list and the page of one customer. The server checks each one again. */
export async function customerPermissions(): Promise<CustomerPermissions> {
  const [canEdit, canWriteConsent, canResolveIdentity, canErase, canRetain, canCreateOrder, canReadOrders, canReadReviews, canUpdateOrders, canCreateReviews] = await Promise.all([
    hasAdminPermission("customers.write"), hasAdminPermission("customers.consent.write"), hasAdminPermission("customers.identity.resolve"), hasAdminPermission("customers.anonymize"),
    hasAdminPermission("customers.retention.manage"), hasAdminPermission("orders.create"), hasAdminPermission("orders.read"), hasAdminPermission("reviews.read"),
    hasAdminPermission("orders.update"), hasAdminPermission("reviews.create"),
  ]);
  return { canEdit, canWriteConsent, canResolveIdentity, canErase, canRetain, canCreateOrder, canReadOrders, canReadReviews, canAskForReview: canUpdateOrders && canCreateReviews };
}
