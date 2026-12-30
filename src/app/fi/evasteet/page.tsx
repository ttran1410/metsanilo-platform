import type { Metadata } from "next";
import { CookiesPage } from "@/app/cookies-page";
import { db } from "@/db/client";
import { getStorefrontShop } from "@/domain/availability";
import { resolveStorefrontTheme } from "@/domain/storefront-themes";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Evästeet | METSÄNILO" };

export default async function FinnishCookiesPage() {
  const shop = await getStorefrontShop(db());
  return <CookiesPage locale="fi" theme={resolveStorefrontTheme(shop?.storefrontTheme)} phone={shop?.contactPhone} />;
}
