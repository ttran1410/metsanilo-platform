import { notFound } from "next/navigation";
import { loadInfo, pageLocale } from "../_shop/load";
import { showLook } from "../_looks/show-look";

export default async function HowItWorksPage({ params }: { params: Promise<{ locale: string }> }) {
  const info = await loadInfo(pageLocale((await params).locale));
  if (info.shop?.howItWorksVisible === false) notFound();
  return showLook(info.shop, ({ InfoPage }, theme) => <InfoPage {...info} kind="how-it-works" theme={theme} />);
}
