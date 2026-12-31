import { notFound } from "next/navigation";
import { loadInfo, pageLocale } from "../_shop/load";
import { showLook } from "../_looks/show-look";

export default async function AboutPage({ params }: { params: Promise<{ locale: string }> }) {
  const info = await loadInfo(pageLocale((await params).locale));
  if (info.shop?.aboutUsVisible === false) notFound();
  return showLook(info.shop, ({ InfoPage }, theme) => <InfoPage {...info} kind="about" theme={theme} />);
}
