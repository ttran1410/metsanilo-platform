import { notFound } from "next/navigation";
import { db } from "@/db/client";
import { getStorefrontShop } from "@/domain/availability";
import { isLocale, type Locale } from "@/lib/format";
import { InfoPage } from "../info-page";
import { resolveStorefrontTheme } from "@/domain/storefront-themes";

export default async function HowItWorksPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  if (!isLocale(rawLocale)) notFound();
  const shop = await getStorefrontShop(db());
  if (shop?.howItWorksVisible === false) notFound();
  return (
    <InfoPage
      locale={rawLocale as Locale}
      kind="how-it-works"
      contactPhone={shop?.contactPhone}
      contactEmail={shop?.contactEmail}
      reviewsVisible={shop?.reviewsVisible ?? true}
      howItWorksVisible={shop?.howItWorksVisible ?? true}
      aboutUsVisible={shop?.aboutUsVisible ?? true}
      logoUrl={shop?.logoUrl}
      theme={resolveStorefrontTheme(shop?.storefrontTheme)}
    />
  );
}
