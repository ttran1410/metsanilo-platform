import { headers } from "next/headers";
import { ADMIN_REQUESTED_PATH_HEADER } from "@/lib/safe-redirect";
import { shopForNotFound } from "./[locale]/_shop/load";
import { showLook } from "./[locale]/_looks/show-look";

export default async function RootNotFound() {
  // Next.js draws this with every page, so the admin does not read the shop for it.
  const found = (await headers()).has(ADMIN_REQUESTED_PATH_HEADER) ? undefined : await shopForNotFound();
  return showLook(found?.shop, ({ NotFoundPage }, theme) => <NotFoundPage {...found} theme={theme} />, { opening: null });
}
