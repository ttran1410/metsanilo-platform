import type { Metadata } from "next";
import { PrivacyNotice } from "@/app/privacy-notice";
import { showLook } from "@/app/[locale]/_looks/show-look";
import { loadLegal } from "@/app/[locale]/_shop/load";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Tietosuojaseloste | METSÄNILO" };

export default async function FinnishPrivacyNoticePage() {
  const data = await loadLegal();
  return showLook(data?.shop, ({ legal }, theme) => <PrivacyNotice {...data} locale="fi" theme={theme} legal={legal} />, { opening: null });
}
