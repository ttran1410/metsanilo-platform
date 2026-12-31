import { loadReserve, pageLocale } from "../_shop/load";
import { showLook } from "../_looks/show-look";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function ReservePage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ product?: string; package?: string; notice?: string }> }) {
  const locale = pageLocale((await params).locale);
  const reserve = await loadReserve(locale, await searchParams);
  return showLook(reserve?.shop, ({ ReservePage, NoShopPage }, theme) => reserve ? <ReservePage {...reserve} theme={theme} /> : <NoShopPage locale={locale} theme={theme} />);
}
