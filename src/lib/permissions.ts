/** Shared permission catalogue used by both the server guard and the admin UI. */
export const PERMISSIONS = [
  "dashboard.read", "notifications.read",
  "reports.sales.read", "reports.capacity.read", "reports.payments.read", "reports.customers.read",
  "orders.read", "orders.create", "orders.update", "orders.transition", "orders.payment.read", "orders.payment.write", "orders.pricing", "orders.refund", "orders.refund.override", "orders.export", "orders.delete", "orders.archive", "orders.override_closed_date", "orders.season_link",
  "waiting_list.read", "waiting_list.write",
  "catalog.product.read", "catalog.product.copy", "catalog.product.write", "catalog.product.delete", "catalog.package.write",
  "availability.read", "availability.write", "availability.sold_out", "availability.cutoff.override",
  "delivery.override", "theme.manage",
  "media.read", "media.write",
  "customers.read", "customers.write", "customers.anonymize", "customers.retention.manage", "customers.identity.resolve", "customers.consent.write",
  "pickers.read", "pickers.manage", "picking.read", "picking.write", "picking.pay",
  "inbox.read", "inbox.reply", "inbox.manage",
  "reviews.read", "reviews.create", "reviews.moderate", "reviews.feature", "reviews.visibility",
  "shop_users.read", "shop_users.manage", "shop_users.password_reset", "shop_permissions.read", "shop_permissions.assign",
  "settings.read", "settings.operational", "settings.sources.read", "settings.sources.manage", "settings.fulfillment.read", "settings.fulfillment.manage", "audit.read", "audit.export",
] as const;

export const COMING_SOON_PERMISSIONS = [
  "catalog.preview", "availability.override", "pickup.read", "pickup.write",
  "invoices.read", "invoices.issue", "invoices.download",
  "reviews.edit_display", "reviews.confirm_publication", "cms.preview",
  "media.delete", "media.primary_image",
  // #603: listed in Users & permissions before anything checked them.
  "delivery.read", "delivery.write", "reviews.write", "customers.consent.read",
  "catalog.package.read", "cms.read", "cms.edit", "cms.publish",
] as const;

export type Permission = (typeof PERMISSIONS)[number];
export type Role = "ADMIN" | "MANAGER" | "STAFF" | "CONTENT_CREATOR";

export const HIGH_RISK_PERMISSIONS: Permission[] = [
  "orders.delete",
  "customers.anonymize",
  "customers.identity.resolve",
  "customers.retention.manage",
  "orders.export",
  "orders.season_link",
  "picking.pay",
  "audit.export",
  "catalog.product.delete",
  "delivery.override",
  "shop_users.manage",
  "shop_users.password_reset",
  "shop_permissions.assign",
  "settings.operational",
  "settings.sources.manage",
  "settings.fulfillment.manage",
];

export function isHighRiskPermission(permission: string): boolean {
  return HIGH_RISK_PERMISSIONS.includes(permission as Permission);
}

export function defaultPermissionsForRole(role: Role): Permission[] {
  if (role === "ADMIN") return [...PERMISSIONS];
  if (role === "MANAGER") return PERMISSIONS.filter((p) => p !== "orders.delete" && p !== "audit.export");
  if (role === "STAFF") return [
    "dashboard.read", "notifications.read", "reports.capacity.read",
    "orders.read", "orders.create", "orders.update", "orders.transition", "orders.payment.read", "orders.payment.write",
    "waiting_list.read", "waiting_list.write",
    // #603: sold-out locks are floor work, capacity planning (availability.write) is the manager's, and review moderation is content work.
    "catalog.product.read", "availability.read", "availability.sold_out",
    "customers.read", "customers.write",
    "inbox.read", "inbox.reply",
    "reviews.read", "reviews.create", "media.read", "media.write",
  ];
  // #603: content creators read the catalog, edit product copy (names and descriptions, not sales dates), and manage the storefront theme.
  if (role === "CONTENT_CREATOR") return ["media.read", "media.write", "reviews.read", "reviews.create", "reviews.moderate", "catalog.product.read", "catalog.product.copy", "theme.manage"];
  return [];
}

export const LEGACY_PERMISSION_ALIASES: Partial<Record<string, Permission>> = {
  "catalog.product.delete_unreferenced": "catalog.product.delete",
};

export function normalizePermission(permission: string): Permission | null {
  return (PERMISSIONS as readonly string[]).includes(permission)
    ? (permission as Permission)
    : LEGACY_PERMISSION_ALIASES[permission] ?? null;
}

export function resolveUserPermissions(role: Role, overrides: ReadonlyArray<{ permission: string; granted: boolean }>) {
  const defaults = defaultPermissionsForRole(role);
  if (role === "ADMIN") return { permissions: defaults, customOverrides: { granted: [] as Permission[], revoked: [] as Permission[] } };
  const granted = new Set<Permission>();
  const revoked = new Set<Permission>();
  for (const override of overrides) {
    const permission = normalizePermission(override.permission);
    if (permission) (override.granted ? granted : revoked).add(permission);
  }
  return {
    permissions: [...new Set([...defaults, ...granted])].filter((permission) => !revoked.has(permission)),
    customOverrides: {
      granted: [...granted].filter((permission) => !defaults.includes(permission) && !revoked.has(permission)),
      revoked: [...revoked],
    },
  };
}

/** User-facing permission names, shared by the Users page and "View only" notices. */
export const PERMISSION_LABELS: Record<Permission, string> = {
  "dashboard.read": "See the dashboard",
  "notifications.read": "See notifications",
  "orders.read": "See orders",
  "orders.create": "Create orders",
  "orders.update": "Edit orders",
  "orders.transition": "Move orders to the next step",
  "orders.payment.read": "See payments",
  "orders.payment.write": "Record payments",
  "orders.pricing": "Change agreed prices",
  "orders.refund": "Refund",
  "orders.refund.override": "Refund after the refund window",
  "orders.export": "Export orders with customer data",
  "orders.delete": "Delete for good: test orders and orders that nobody paid",
  "orders.archive": "Archive and restore orders",
  "waiting_list.read": "See the waiting list and its phone numbers",
  "waiting_list.write": "Add to the waiting list, mark who was asked, and delete",
  "catalog.product.read": "See products",
  "catalog.product.copy": "Edit product names and descriptions",
  "catalog.product.write": "Edit product codes, dates and visibility",
  "catalog.product.delete": "Delete unused products",
  "catalog.package.write": "Edit packages and prices",
  "availability.read": "See availability",
  "availability.write": "Edit capacity and dates",
  "availability.sold_out": "Mark a day sold out",
  "delivery.override": "Change delivery fees",
  "customers.read": "See customers and their history",
  "customers.write": "Edit customers and notes",
  "customers.identity.resolve": "Join customer profiles",
  "customers.anonymize": "Erase customer data",
  "customers.retention.manage": "Keep customer data longer",
  "customers.consent.write": "Change who gets offers",
  "pickers.read": "See pickers and their phone numbers",
  "pickers.manage": "Add and change pickers",
  "picking.read": "See picking trips",
  "picking.write": "Write answers to trips and record litres",
  "picking.pay": "See what pickers are owed, pay, buy without a trip, cancel records, download the list and delete old records",
  "inbox.read": "See conversations with customers",
  "inbox.reply": "Answer, assign, close and set conversations for later",
  "inbox.manage": "Block visitors, delete conversations and change the bot's answers",
  "reviews.read": "See reviews",
  "reviews.create": "Add reviews",
  "reviews.moderate": "Publish and reject reviews",
  "reviews.feature": "Feature reviews on the home page",
  "reviews.visibility": "Show or hide reviews in the shop",
  "theme.manage": "Change the storefront theme",
  "media.read": "See photos",
  "media.write": "Add and arrange photos",
  "shop_users.read": "See users",
  "shop_users.manage": "Add and manage users",
  "shop_users.password_reset": "Give new first passwords",
  "shop_permissions.read": "See permissions",
  "shop_permissions.assign": "Change permissions",
  "settings.read": "See settings",
  "settings.operational": "Change settings",
  "settings.sources.manage": "Change order sources",
  "settings.fulfillment.manage": "Change pickup and delivery places",
  "audit.read": "See the audit log",
  "reports.sales.read": "See the sales and visits reports",
  "reports.capacity.read": "See the capacity report",
  "reports.payments.read": "See the payments report",
  "reports.customers.read": "See the customer report",
  "orders.override_closed_date": "Order on closed days",
  "orders.season_link": "Link orders to seasons",
  "availability.cutoff.override": "Order after the same-day cutoff",
  "settings.sources.read": "See order sources",
  "settings.fulfillment.read": "See pickup and delivery places",
  "audit.export": "Export the audit log",
};

export function permissionLabel(key: string) {
  return PERMISSION_LABELS[key as Permission] ?? key.replaceAll(".", " ");
}

export type PermissionGroup = "orders" | "availability" | "products" | "customers" | "inbox" | "pickers" | "storefront" | "reports" | "administration";

/** Where each permission appears in the list of a user's permissions; typed so a new permission can't be left out (#604 B2). */
export const PERMISSION_GROUP: Record<Permission, PermissionGroup> = {
  "dashboard.read": "reports", "notifications.read": "reports",
  "orders.read": "orders", "orders.create": "orders", "orders.update": "orders", "orders.transition": "orders",
  "orders.payment.read": "orders", "orders.payment.write": "orders", "orders.pricing": "orders", "orders.refund": "orders", "orders.refund.override": "orders", "orders.export": "orders", "orders.delete": "orders",
  "orders.archive": "orders", "orders.override_closed_date": "orders", "orders.season_link": "orders",
  "waiting_list.read": "orders", "waiting_list.write": "orders",
  "reports.sales.read": "reports", "reports.capacity.read": "reports", "reports.payments.read": "reports", "reports.customers.read": "reports",
  "availability.read": "availability", "availability.write": "availability", "availability.sold_out": "availability",
  "availability.cutoff.override": "availability", "delivery.override": "availability",
  "customers.read": "customers", "customers.write": "customers", "customers.identity.resolve": "customers", "customers.anonymize": "customers",
  "customers.retention.manage": "customers", "customers.consent.write": "customers",
  "pickers.read": "pickers", "pickers.manage": "pickers", "picking.read": "pickers", "picking.write": "pickers", "picking.pay": "pickers",
  "inbox.read": "inbox", "inbox.reply": "inbox", "inbox.manage": "inbox",
  "catalog.product.read": "products", "catalog.product.copy": "products", "catalog.product.write": "products", "catalog.product.delete": "products", "catalog.package.write": "products",
  "reviews.read": "storefront", "reviews.create": "storefront", "reviews.moderate": "storefront",
  "reviews.feature": "storefront", "reviews.visibility": "storefront", "theme.manage": "storefront", "media.read": "products", "media.write": "products",
  "shop_users.read": "administration", "shop_users.manage": "administration", "shop_users.password_reset": "administration",
  "shop_permissions.read": "administration", "shop_permissions.assign": "administration", "settings.read": "administration",
  "settings.operational": "administration", "settings.sources.read": "administration", "settings.sources.manage": "administration",
  "settings.fulfillment.read": "administration", "settings.fulfillment.manage": "administration", "audit.read": "administration",
  "audit.export": "administration",
};
