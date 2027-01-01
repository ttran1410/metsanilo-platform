import { headers } from "next/headers";
import { ADMIN_REQUESTED_PATH_HEADER } from "@/lib/safe-redirect";
import { shopForNotFound } from "./[locale]/_shop/load";
import { showLook } from "./[locale]/_looks/show-look";

export default async function RootNotFound() {
  // Next.js draws this with every page, so the admin does not read the shop for it.
  const sent = await headers();
  const found = sent.has(ADMIN_REQUESTED_PATH_HEADER) ? undefined : await shopForNotFound();
  // Also an address that no page has, such as /en/abc, ends here, so it speaks that language (#1422). `src/proxy.ts` sets it.
  const inShop = sent.get("x-storefront-locale");
  const locale = inShop === "fi" || inShop === "en" ? inShop : undefined;
  return showLook(found?.shop, ({ NotFoundPage }, theme) => <NotFoundPage {...found} locale={locale} theme={theme} />, { opening: null });
}
