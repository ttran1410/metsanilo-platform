import type { Metadata } from "next";
import { PrivacyNotice } from "@/app/privacy-notice";
import { showLook } from "@/app/[locale]/_looks/show-look";
import { storefrontShop } from "@/app/[locale]/_shop/load";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Tietosuojaseloste | METSÄNILO" };

export default async function FinnishPrivacyNoticePage() {
  const shop = await storefrontShop();
  return showLook(shop, ({ legal }, theme) => <PrivacyNotice locale="fi" theme={theme} legal={legal} phone={shop?.contactPhone} businessName={shop?.businessName} businessId={shop?.businessId} />);
}
