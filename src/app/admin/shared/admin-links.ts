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
