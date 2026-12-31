import { notFound } from "next/navigation";
import { loadShopInfo, pageLocale } from "../_shop/load";
import { showLook } from "../_looks/show-look";

export default async function AboutPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = pageLocale((await params).locale);
  const shop = await loadShopInfo();
  if (shop?.aboutUsVisible === false) notFound();
  return showLook(shop, ({ InfoPage }, theme) => <InfoPage {...shop} locale={locale} kind="about" theme={theme} />);
}
