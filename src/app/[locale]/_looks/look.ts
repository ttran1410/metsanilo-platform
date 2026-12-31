import type { ComponentType, ReactNode } from "react";
import type { StorefrontThemeKey } from "@/domain/storefront-looks";
import type { Locale } from "@/lib/format";
import type { HomeData, ReserveData, ReviewsData, ShopInfo } from "../_shop/load";

type Themed = { theme: StorefrontThemeKey };

/** The parts that the text of the privacy notice and the Cookies page is put in. */
export type LegalParts = {
  /** `updated` is a business date (`YYYY-MM-DD`), `other` the other one of the two pages. */
  Page: ComponentType<Themed & { locale: Locale; title: string; updated: string; switchHref: string; other: { href: string; label: string }; children: ReactNode }>;
  Section: ComponentType<{ heading: string; children: ReactNode }>;
  linkClass: string;
};

/** The pages that every look draws. They get their data and never load it, so all looks show the same. */
export type Look = {
  HomePage: ComponentType<Themed & HomeData>;
  ReservePage: ComponentType<Themed & ReserveData>;
  ReviewsPage: ComponentType<Themed & ReviewsData>;
  /** Without the shop's settings when the shop is not configured. */
  InfoPage: ComponentType<Themed & Partial<ShopInfo> & { locale: Locale; kind: "how-it-works" | "about" }>;
  legal: LegalParts;
  /** Without a `locale` for an address outside the Finnish and English shop, and without a `shop` when it could not be read. */
  NotFoundPage: ComponentType<Themed & { locale?: Locale; shop?: ShopInfo; today?: string }>;
  NoShopPage: ComponentType<{ locale: Locale }>;
};
