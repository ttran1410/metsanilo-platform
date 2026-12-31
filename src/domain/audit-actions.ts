import type { AuditView } from "./audit-query";
import type { OrderStatus } from "./order-transitions";

/**
 * What each action is called in the audit log (#959): one exact entry per action, also for names only older rows have.
 * An action that is not here shows its code, so a missing title is seen instead of guessed (#811).
 */
export const AUDIT_ACTION_TITLES: Readonly<Record<string, string>> = {
  "order.created": "Created the order",
  "order.historical_created": "Recorded a past order",
  "order.updated": "Edited the order",
  "order.status_changed": "Moved the order",
  "order.pickup_confirmed": "Confirmed the pickup",
  "order.note_added": "Added a note",
  "order.link_created": "Made the customer's private link",
  "order.link_turned_off": "Turned off the customer's private link",
  "order.review_asked": "Asked the customer for a review",
  "order.pricing_updated": "Changed the price",
  "order.delivery_fee_set": "Set the delivery fee",
  "order.payment_recorded": "Took a payment",
  "order.refund_recorded": "Refunded",
  "order.archived": "Archived the order",
  "order.unarchived": "Restored the order",
  "order.permanently_deleted": "Deleted the order",
  "order.customer_identity_resolved": "Chose the customer of the order",
  "order.customer_changed": "Changed the customer of the order",
  "order.season_link_changed": "Linked the order to a season",
  "order.delivery_exception.customer_unavailable": "Customer was not there",
  "order.delivery_exception.address_issue": "Problem with the address",
  "order.delivery_exception.delivery_delayed": "Delivery is late",
  "order.delivery_exception.delivery_failed": "Delivery failed",
  "order.delivery_exception.rescheduled": "Rescheduled the delivery",

  "capacity.updated": "Changed capacity",
  "capacity.reserved": "Reserved berries",
  "capacity.reserved_corrected": "Corrected the reserved berries",
  "capacity.released": "Released berries",
  "availability.planned": "Planned capacity",
  "availability.closed": "Closed a day",
  "availability.reopened": "Opened a day",
  "availability.closed_for_cutover": "Closed a day for the season change",
  "availability.cutoff_override.updated": "Changed the same-day cutoff",
  "sold_out.set": "Marked as sold out",
  "sold_out.cleared": "Removed sold out",

  "product.created": "Added a product",
  "product.updated": "Edited the product",
  "product.activated": "Restored the product",
  "product.archived": "Archived the product",
  "product.deleted": "Deleted the product",
  "product.reordered": "Changed the order of products",
  "package.created": "Added a package",
  "package.updated": "Edited the package",
  "package.default_changed": "Changed the default package",
  "package.reordered": "Changed the order of packages",
  "package.deleted": "Deleted the package",
  "media.uploaded": "Added a photo",
  "media.alt_text_updated": "Edited a photo's text",
  "media.primary_changed": "Changed the main photo",
  "media.reordered": "Changed the order of photos",
  "media.deleted": "Deleted a photo",

  "season.created": "Added a season",
  "season.cloned": "Copied a season",
  "season.updated": "Edited the season",
  "season.status_changed": "Changed the state of the season",
  "season.archived": "Archived the season",
  "season.deleted": "Deleted the season",
  "harvest_season.created": "Added a harvest",
  "harvest_season.updated": "Edited the harvest",
  "harvest_season.archived": "Archived the harvest",
  "harvest_season.deleted": "Deleted the harvest",
  "harvest_season.mapped": "Linked the harvest to a season",
  "harvest_season.unmapped": "Removed the harvest from a season",

  "customer.created": "Added a customer",
  "customer.updated": "Edited the customer",
  "customer.profile_updated": "Updated the customer from an order",
  "customer.contact_confirmed": "Confirmed the contact details",
  "customer.marketing_consent_updated": "Changed who gets offers",
  "customer.merged": "Joined two customers",
  "customer.identity_kept_separate": "Kept two customers apart",
  "customer.retention_hold_created": "Kept customer data longer",
  "customer.retention_hold_released": "Stopped keeping customer data longer",
  "customer.anonymized": "Erased customer data",

  "picker.created": "Added a picker",
  "picker.updated": "Edited the picker",
  "picker.note_saved": "Saved a note on the picker",
  "picker.status_changed": "Changed the status of the picker",
  "picker.deleted": "Deleted a picker for good",
  "picker.old_deleted": "Deleted old pickers",
  "picker.applied": "Signed up in the shop",
  "picker.applied_again": "Signed up again in the shop",
  "picker.answers_used": "Used the new answers of the picker",
  "picker.answers_kept": "Kept the old answers of the picker",
  "picker_price.changed": "Changed the usual picker price",
  "picker_levels.changed": "Changed what the picker levels mean",

  "waiting_list.created": "Joined the waiting list",
  "waiting_list.updated": "Changed the place in line",
  "waiting_list.asked": "Asked if they still want the berries",
  "waiting_list.no_answer": "Marked as not answering",
  "waiting_list.kept_waiting": "Put back to waiting",
  "waiting_list.archived": "Archived the place in line",
  "waiting_list.put_back": "Put the place in line back",
  "waiting_list.ordered": "Made the order from the waiting list",
  "waiting_list.deleted": "Deleted a place in line for good",

  "message.sent": "Answered in a conversation",
  "conversation.assigned": "Gave the conversation to somebody",
  "conversation.closed": "Closed the conversation",
  "conversation.reopened": "Opened the conversation again",

  "review.manual_created": "Added a review",
  "review.updated": "Edited the review",
  "review.pending": "Moved the review back to waiting",
  "review.pending_confirmation": "Moved the review to waiting for confirmation",
  "review.approved": "Published the review",
  "review.rejected": "Rejected the review",
  "review.hidden": "Hid the review",
  "review.archived": "Archived the review",
  "review.seller_replied": "Replied to the review",
  "review.identity_linked": "Linked the review to a customer",
  "review.publication_confirmed": "Confirmed that the review may be shown",
  "review.publication_identity_changed": "Changed the name shown on the review",
  "review.deleted": "Deleted the review",

  "theme.draft_saved": "Tried a theme",
  "theme.draft_discarded": "Discarded the theme draft",
  "theme.published": "Published a theme",
  "theme.rolled_back": "Went back to an earlier theme",

  "shop.settings_updated": "Changed the settings",
  "payment_method.enabled": "Turned on a payment method",
  "payment_method.disabled": "Turned off a payment method",
  "payment_method.deleted": "Deleted a payment method",
  "settings.order_source.created": "Added an order source",
  "settings.order_source.updated": "Edited an order source",
  "settings.order_source.deleted": "Deleted an order source",
  "settings.fulfillment_location.created": "Added a place",
  "settings.fulfillment_location.updated": "Edited a place",
  "settings.fulfillment_location.deleted": "Deleted a place",

  "user.created": "Added a user",
  "user.profile_updated": "Changed the name of a user",
  "user.role_updated": "Changed the role",
  "user.permission_granted": "Gave a permission",
  "user.permission_revoked": "Took away a permission",
  "user.permissions_reset_to_default": "Reset the permissions to the role",
  "user.activated": "Activated the user",
  "user.suspended": "Suspended the user",
  "user.password_changed": "Changed the password",
  "user.temporary_password_issued": "Gave a new first password",
  "user.temporary_password_regenerated": "Gave a new first password",
  "user.temporary_password_expired": "The first password expired",
  "user.session_revoked": "Signed out one device",
  "user.sessions_revoked": "Signed out everywhere",

  "notification.marked_read": "Marked a notification as read",
  "notification.marked_unread": "Marked a notification as unread",
  "notification.filtered_set_marked_read": "Marked notifications as read",
  "automation.run_started": "Started the daily run",
  "auth.canary_rotated": "Changed the sign-in test account",
  "auth.cutover_executed": "Moved sign-in to the new system",
  "auth.cutover_lock_recovered": "Unlocked the move of sign-in",
  "production.test_data_cleanup": "Removed test data",
  "data.cleaned_up": "Deleted old data",

  // Only on older rows.
  "order.deleted": "Deleted the order",
  "order.status_transition": "Moved the order",
  "order.price_adjusted": "Changed the price",
  "order.price_override": "Changed the price",
  "order.refund": "Refunded",
  "orders.export": "Exported orders",
  "customer.anonymize": "Erased customer data",
  "customer.contact_confirmation_migrated": "Carried over the contact confirmation",
  "customer.identity_merged": "Joined two customers",
  "customer.notes_updated": "Edited the notes",
  "settings.update": "Changed the settings",
  "user.assign_permission": "Gave a permission",
  "user.grant_permission": "Gave a permission",
  "user.change_role": "Changed the role",
  "user.permissions_reset": "Reset the permissions to the role",
  "user.password_reset": "Gave a new first password",
};

/** A status change is called by the step it made. */
const ORDER_STEP_TITLES: Readonly<Record<OrderStatus, string>> = {
  NEW: "Moved the order back to new",
  CONFIRMED: "Confirmed the order",
  PICKING: "Started packing",
  READY: "Marked as ready",
  OUT_FOR_DELIVERY: "Sent out for delivery",
  PICKED_UP: "Handed over",
  DELIVERED: "Delivered the order",
  CUSTOMER_DECLINED: "Customer declined the order",
  CANCELLED: "Cancelled the order",
  CANCELLED_BY_CUSTOMER: "Customer cancelled the order",
  REJECTED: "Rejected the order",
  NO_SHOW: "Marked as not picked up",
  REFUNDED: "Marked as refunded",
};

export function auditActionTitle(action: string, details?: Record<string, unknown>) {
  const name = action.toLowerCase();
  const status = String(details?.to);
  if ((name === "order.status_changed" || name === "order.status_transition") && Object.hasOwn(ORDER_STEP_TITLES, status)) return ORDER_STEP_TITLES[status as OrderStatus];
  // Every moderation is stored under the review's status, also one that left the status as it was (#963).
  const changed = details?.changedFields;
  if (/^review\.(pending|approved|rejected|hidden|archived)$/.test(name) && Array.isArray(changed) && changed.length > 0 && !changed.includes("status")) {
    return !changed.includes("featured") ? AUDIT_ACTION_TITLES["review.updated"] : details?.featured ? "Featured the review" : "Stopped featuring the review";
  }
  return Object.hasOwn(AUDIT_ACTION_TITLES, name) ? AUDIT_ACTION_TITLES[name] : action;
}

/** The actions of each view. An action may be in more than one. */
export const AUDIT_VIEW_ACTIONS: Readonly<Record<Exclude<AuditView, "all">, readonly string[]>> = {
  money: [
    "order.pricing_updated", "order.delivery_fee_set", "order.payment_recorded", "order.refund_recorded",
    "package.updated", "picker_price.changed", "payment_method.enabled", "payment_method.disabled", "payment_method.deleted",
    "order.price_adjusted", "order.price_override", "order.refund",
  ],
  permissions: [
    "user.created", "user.role_updated", "user.permission_granted", "user.permission_revoked", "user.permissions_reset_to_default",
    "user.activated", "user.suspended", "user.password_changed", "user.temporary_password_issued", "user.temporary_password_regenerated",
    "user.temporary_password_expired", "user.session_revoked", "user.sessions_revoked",
    "user.assign_permission", "user.grant_permission", "user.change_role", "user.permissions_reset", "user.password_reset",
  ],
  personal: [
    ...Object.keys(AUDIT_ACTION_TITLES).filter((action) => action.startsWith("customer.") || action.startsWith("picker.") || action.startsWith("waiting_list.") || action.startsWith("conversation.") || action.startsWith("message.")),
    "order.customer_identity_resolved", "order.customer_changed", "order.link_created", "order.link_turned_off", "order.permanently_deleted", "order.deleted", "orders.export",
    "review.identity_linked", "review.publication_identity_changed", "review.deleted", "user.profile_updated",
    // Places in line and messages will be personal data (#1195, #1201).
    "data.cleaned_up",
  ],
};
