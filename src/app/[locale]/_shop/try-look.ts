import { cache } from "react";
import { headers } from "next/headers";
import { db } from "@/db/client";
import { assertOperationalAccess, requirePermission } from "@/domain/access";
import { isStorefrontAppearance, sameAppearance, type StorefrontAppearance } from "@/domain/storefront-looks";
import { getStorefrontDraft } from "@/domain/storefront-themes";
import { TRY_LOOK_COOKIE } from "@/lib/browser-storage";
import { ADMIN_REQUESTED_PATH_HEADER } from "@/lib/safe-redirect";
import type { Locale } from "@/lib/format";

/** Once for each request, because Next.js draws the not-found pages with every page. Anything that fails shows the live shop. */
const staffMayTry = cache(async () => {
  const request = new Request("http://internal/", { headers: await headers() });
  try {
    assertOperationalAccess(await requirePermission(db(), request, "theme.manage"));
    return true;
  } catch {
    return false;
  }
});
const draft = cache(() => getStorefrontDraft(db()).catch(() => null));

/** `?look-preview=<look>.<theme>`, which the admin puts in its small picture of the shop. */
function previewed(value: unknown): StorefrontAppearance | null {
  const [lookKey, themeKey] = typeof value === "string" ? value.split(".") : [];
  const appearance = { lookKey, themeKey };
  return isStorefrontAppearance(appearance) ? appearance : null;
}

export type TryOut = { appearance: StorefrontAppearance; /** The language of the bar at the top. Without it there is no bar. */ bar?: Locale };

/**
 * The look that staff with `theme.manage` see instead of the live one, or null. Customers have neither the cookie nor
 * the preview address, so for them nothing is asked from the database.
 */
export async function tryOut(live: StorefrontAppearance, preview: unknown): Promise<TryOut | null> {
  const requestHeaders = await headers();
  const small = previewed(preview);
  const trying = !small && !requestHeaders.has(ADMIN_REQUESTED_PATH_HEADER) && !!requestHeaders.get("cookie")?.split(/;\s*/).includes(`${TRY_LOOK_COOKIE}=1`);
  if (!(small || trying) || !await staffMayTry()) return null;
  if (small) return { appearance: small };
  const chosen = await draft();
  // After publishing, customers see it too.
  if (!chosen || sameAppearance(chosen, live)) return null;
  return { appearance: chosen, bar: requestHeaders.get("x-storefront-locale") === "en" ? "en" : "fi" };
}
