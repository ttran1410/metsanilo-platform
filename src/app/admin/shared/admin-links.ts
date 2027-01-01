export type AdminShortcut = { id: string; label: string; href: string };
export type AdminNavigationItem = { id: string; label: string; group?: string; href?: string; enabled: boolean; /** Only in the phone's menu: a computer has it as a shortcut. */ phoneOnly?: boolean; /** Screens or saved views inside the module that people open several times a day. */ shortcuts?: AdminShortcut[] };

/** Which admin modules (navigation ids such as "orders") the user can open, from `adminModuleAccess` in portal-auth. */
export type AdminModuleAccess = Readonly<Record<string, boolean>>;

/**
 * Whether a drill-down link to `href` should show: a link to `/admin/<module>` needs that module's
 * permission, so users don't land on an access-denied page (#604). Other links are always shown.
 */
export function canOpenAdminHref(href: string, access: AdminModuleAccess) {
  const moduleId = /^\/admin\/([a-z-]+)/.exec(href)?.[1];
  return moduleId === undefined || access[moduleId] !== false;
}

/** Where an admin navigation item links: the dashboard is `/admin`, every other module is `/admin/<id>`. */
export function adminNavigationHref(item: { id: string; href?: string }) {
  return item.href ?? (item.id === "dashboard" ? "/admin" : `/admin/${item.id}`);
}

/**
 * The first navigation item the user can open other than the dashboard, so `/admin` can send users without
 * dashboard access somewhere useful instead of a dead end (#531); `null` when no item is enabled.
 */
export function firstPermittedAdminHref(items: readonly { id: string; href?: string; enabled: boolean }[]) {
  const href = items.filter((item) => item.enabled).map(adminNavigationHref).find((candidate) => candidate !== "/admin");
  return href ?? null;
}
