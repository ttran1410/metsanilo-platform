import { notFound } from "next/navigation";
import { loadShopInfo, pageLocale } from "../_shop/load";
import { showLook } from "../_looks/show-look";

export default async function HowItWorksPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = pageLocale((await params).locale);
  const shop = await loadShopInfo();
  if (shop?.howItWorksVisible === false) notFound();
  return showLook(shop, ({ InfoPage }, theme) => <InfoPage {...shop} locale={locale} kind="how-it-works" theme={theme} />);
}
