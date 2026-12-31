import type { Metadata } from "next";
import { PrivacyNotice } from "@/app/privacy-notice";
import { showLook } from "@/app/[locale]/_looks/show-look";
import { loadLegal } from "@/app/[locale]/_shop/load";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Privacy notice | METSÄNILO" };

export default async function EnglishPrivacyNoticePage() {
  const data = await loadLegal();
  return showLook(data?.shop, ({ legal }, theme) => <PrivacyNotice {...data} locale="en" theme={theme} legal={legal} />, { opening: null });
}
