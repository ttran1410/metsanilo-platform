import type { Metadata } from "next";
import { PrivacyNotice } from "@/app/privacy-notice";
import { db } from "@/db/client";
import { getStorefrontShop } from "@/domain/availability";
import { resolveStorefrontTheme } from "@/domain/storefront-themes";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Tietosuojaseloste | METSÄNILO" };

export default async function FinnishPrivacyNoticePage() {
  const shop = await getStorefrontShop(db());
  return <PrivacyNotice locale="fi" theme={resolveStorefrontTheme(shop?.storefrontTheme)} phone={shop?.contactPhone} businessName={shop?.businessName} businessId={shop?.businessId} />;
}
