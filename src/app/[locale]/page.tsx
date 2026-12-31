import { loadHome, pageLocale } from "./_shop/load";
import { showLook } from "./_looks/show-look";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function ShopPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ "theme-preview"?: string }> }) {
  const locale = pageLocale((await params).locale);
  const home = await loadHome(locale);
  return showLook(home?.shop, ({ HomePage, NoShopPage }, theme) => home ? <HomePage {...home} theme={theme} /> : <NoShopPage locale={locale} />, (await searchParams)["theme-preview"]);
}
