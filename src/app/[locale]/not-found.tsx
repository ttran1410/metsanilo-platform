import { headers } from "next/headers";
import { shopForNotFound } from "./_shop/load";
import { showLook } from "./_looks/show-look";

export default async function StorefrontNotFound() {
  // A not-found page gets no params; `src/proxy.ts` sets this one.
  const locale = (await headers()).get("x-storefront-locale") === "en" ? "en" : "fi";
  return showLook(await shopForNotFound(), ({ NotFoundPage }, theme) => <NotFoundPage locale={locale} theme={theme} />);
}
