import { headers } from "next/headers";
import { ADMIN_REQUESTED_PATH_HEADER } from "@/lib/safe-redirect";
import { shopForNotFound } from "./[locale]/_shop/load";
import { showLook } from "./[locale]/_looks/show-look";

export default async function RootNotFound() {
  // Next.js draws this with every page, so the admin does not read the shop for it.
  const shop = (await headers()).has(ADMIN_REQUESTED_PATH_HEADER) ? undefined : await shopForNotFound();
  return showLook(shop, ({ NotFoundPage }, theme) => <NotFoundPage theme={theme} />);
}
