import type { Metadata } from "next";
import { CookiesPage } from "@/app/cookies-page";
import { showLook } from "@/app/[locale]/_looks/show-look";
import { storefrontShop } from "@/app/[locale]/_shop/load";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Cookies | METSÄNILO" };

export default async function EnglishCookiesPage() {
  const shop = await storefrontShop();
  return showLook(shop, ({ legal }, theme) => <CookiesPage locale="en" theme={theme} legal={legal} phone={shop?.contactPhone} />);
}
