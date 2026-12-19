/** Shared permission catalogue used by both the server guard and the admin UI. */
export const PERMISSIONS = [
  "dashboard.read", "notifications.read",
  "reports.sales.read", "reports.capacity.read", "reports.payments.read", "reports.customers.read",
  "orders.read", "orders.create", "orders.update", "orders.transition", "orders.payment.read", "orders.payment.write", "orders.pricing", "orders.refund", "orders.export", "orders.delete", "orders.archive", "orders.override_closed_date",
  "catalog.product.read", "catalog.product.copy", "catalog.product.write", "catalog.product.delete", "catalog.package.read", "catalog.package.write",
  "availability.read", "availability.write", "availability.sold_out", "availability.cutoff.override",
  "delivery.read", "delivery.write", "delivery.override",
  "cms.read", "cms.edit", "cms.publish", "theme.manage",
  "media.read", "media.write",
  "customers.read", "customers.write", "customers.anonymize", "customers.retention.manage", "customers.identity.resolve", "customers.consent.read", "customers.consent.write",
  "reviews.read", "reviews.create", "reviews.write", "reviews.moderate", "reviews.feature", "reviews.visibility",
  "shop_users.read", "shop_users.manage", "shop_users.password_reset", "shop_permissions.read", "shop_permissions.assign",
  "settings.read", "settings.operational", "settings.sources.read", "settings.sources.manage", "settings.fulfillment.read", "settings.fulfillment.manage", "audit.read", "audit.export",
] as const;

export const COMING_SOON_PERMISSIONS = [
  "catalog.preview", "availability.override", "pickup.read", "pickup.write",
  "picking.read", "picking.write", "pickers.read", "pickers.manage",
  "invoices.read", "invoices.issue", "invoices.download",
  "reviews.edit_display", "reviews.confirm_publication", "cms.preview",
  "media.delete", "media.primary_image",
] as const;

export type Permission = (typeof PERMISSIONS)[number];
export type Role = "ADMIN" | "MANAGER" | "STAFF" | "CONTENT_CREATOR";

export const HIGH_RISK_PERMISSIONS: Permission[] = [
  "orders.delete",
  "customers.anonymize",
  "customers.identity.resolve",
  "customers.retention.manage",
  "orders.export",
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
    // #603: sold-out locks are floor work, capacity planning (availability.write) is the manager's, and review moderation is content work.
    "catalog.product.read", "catalog.package.read", "availability.read", "availability.sold_out",
    "delivery.read", "delivery.write", "customers.read", "customers.write", "customers.consent.read",
    "reviews.read", "reviews.create", "reviews.write", "media.read", "media.write",
  ];
  // #603: content creators read the catalog, edit product copy (names and descriptions, not sales dates), and manage the storefront theme.
  if (role === "CONTENT_CREATOR") return ["cms.read", "cms.edit", "media.read", "media.write", "reviews.read", "reviews.create", "reviews.write", "reviews.moderate", "catalog.product.read", "catalog.package.read", "catalog.product.copy", "theme.manage"];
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
  "dashboard.read": "View operations overview",
  "notifications.read": "View notifications",
  "orders.read": "View order list & details",
  "orders.create": "Create manual orders",
  "orders.update": "Edit order details",
  "orders.transition": "Transition order status (Picking/Ready)",
  "orders.payment.read": "View payment status",
  "orders.payment.write": "Record payments",
  "orders.pricing": "Change agreed item prices",
  "orders.refund": "Record refunds",
  "orders.export": "Export order CSV / Customer data",
  "orders.delete": "Permanently delete unpaid/test orders",
  "orders.archive": "Archive & restore completed orders",
  "catalog.product.read": "View products",
  "catalog.product.copy": "Edit product names & descriptions",
  "catalog.product.write": "Edit product codes, dates & visibility",
  "catalog.product.delete": "Delete unreferenced products",
  "catalog.package.read": "View packages",
  "catalog.package.write": "Edit packages & prices",
  "availability.read": "View harvest capacity",
  "availability.write": "Edit capacity & dates",
  "availability.sold_out": "1-Click Sold Out Emergency Lock",
  "delivery.read": "View delivery work",
  "delivery.write": "Update delivery status",
  "delivery.override": "Override delivery fees",
  "customers.read": "View customer profiles & history",
  "customers.write": "Edit customer details & notes",
  "customers.identity.resolve": "Merge customer profiles after identity verification",
  "customers.anonymize": "Anonymize customer data (GDPR)",
  "customers.retention.manage": "Manage customer retention confirmation",
  "customers.consent.read": "View marketing consent",
  "customers.consent.write": "Change marketing consent",
  "reviews.read": "View customer reviews",
  "reviews.create": "Add manual reviews",
  "reviews.moderate": "Moderate reviews",
  "reviews.feature": "Feature reviews on home",
  "reviews.visibility": "Show/hide Reviews page",
  "cms.read": "View site copy",
  "cms.edit": "Edit site copy",
  "cms.publish": "Publish site copy",
  "theme.manage": "Draft, publish and restore Frontstore themes",
  "media.read": "View photo gallery",
  "media.write": "Upload & reorder photo gallery",
  "shop_users.read": "View team roster",
  "shop_users.manage": "Invite & manage staff accounts",
  "shop_users.password_reset": "Reset staff passwords",
  "shop_permissions.read": "View RBAC permissions matrix",
  "shop_permissions.assign": "Assign custom permission overrides",
  "settings.read": "View shop settings",
  "settings.operational": "Change operational settings",
  "settings.sources.manage": "Manage order sources",
  "settings.fulfillment.manage": "Manage fulfillment locations",
  "audit.read": "View access audit log",
  "reports.sales.read": "View sales report",
  "reports.capacity.read": "View capacity report",
  "reports.payments.read": "View payments report",
  "reports.customers.read": "View customer report",
  "orders.override_closed_date": "Override closed dates",
  "availability.cutoff.override": "Override same-day cutoff",
  "reviews.write": "Edit reviews",
  "settings.sources.read": "View order sources",
  "settings.fulfillment.read": "View fulfillment locations",
  "audit.export": "Export audit log",
};

export function permissionLabel(key: string) {
  return PERMISSION_LABELS[key as Permission] ?? key.replaceAll(".", " ");
}

export type PermissionGroup = "overview" | "orders" | "reports" | "availability" | "customers" | "catalog" | "content" | "administration";

/** Where each permission appears in the Users & permissions editor; typed so a new permission can't be left out (#604 B2). */
export const PERMISSION_GROUP: Record<Permission, PermissionGroup> = {
  "dashboard.read": "overview", "notifications.read": "overview",
  "orders.read": "orders", "orders.create": "orders", "orders.update": "orders", "orders.transition": "orders",
  "orders.payment.read": "orders", "orders.payment.write": "orders", "orders.pricing": "orders", "orders.refund": "orders", "orders.export": "orders", "orders.delete": "orders",
  "orders.archive": "orders", "orders.override_closed_date": "orders",
  "reports.sales.read": "reports", "reports.capacity.read": "reports", "reports.payments.read": "reports", "reports.customers.read": "reports",
  "availability.read": "availability", "availability.write": "availability", "availability.sold_out": "availability",
  "availability.cutoff.override": "availability", "delivery.read": "availability", "delivery.write": "availability", "delivery.override": "availability",
  "customers.read": "customers", "customers.write": "customers", "customers.identity.resolve": "customers", "customers.anonymize": "customers",
  "customers.retention.manage": "customers", "customers.consent.read": "customers", "customers.consent.write": "customers",
  "catalog.product.read": "catalog", "catalog.product.copy": "catalog", "catalog.product.write": "catalog", "catalog.product.delete": "catalog",
  "catalog.package.read": "catalog", "catalog.package.write": "catalog",
  "reviews.read": "content", "reviews.create": "content", "reviews.write": "content", "reviews.moderate": "content",
  "reviews.feature": "content", "reviews.visibility": "content", "cms.read": "content", "cms.edit": "content",
  "cms.publish": "content", "theme.manage": "content", "media.read": "content", "media.write": "content",
  "shop_users.read": "administration", "shop_users.manage": "administration", "shop_users.password_reset": "administration",
  "shop_permissions.read": "administration", "shop_permissions.assign": "administration", "settings.read": "administration",
  "settings.operational": "administration", "settings.sources.read": "administration", "settings.sources.manage": "administration",
  "settings.fulfillment.read": "administration", "settings.fulfillment.manage": "administration", "audit.read": "administration",
  "audit.export": "administration",
};
