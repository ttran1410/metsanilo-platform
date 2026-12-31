import type { Metadata } from "next";
import { CookiesPage } from "@/app/cookies-page";
import { showLook } from "@/app/[locale]/_looks/show-look";
import { loadLegal } from "@/app/[locale]/_shop/load";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Evästeet | METSÄNILO" };

export default async function FinnishCookiesPage() {
  const data = await loadLegal();
  return showLook(data?.shop, ({ legal }, theme) => <CookiesPage shop={data?.shop} today={data?.today} countsVisits={data?.countsVisits} locale="fi" theme={theme} legal={legal} />, { opening: null });
}
