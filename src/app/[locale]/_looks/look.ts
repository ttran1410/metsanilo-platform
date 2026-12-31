import type { ComponentType, ReactNode } from "react";
import type { StorefrontThemeKey } from "@/domain/storefront-looks";
import type { Locale } from "@/lib/format";
import type { PickerParts } from "../_shop/picker-sign-up";
import type { HomeData, InfoData, PickerData, ReserveData, ReviewsData, ShopInfo, WriteReviewData } from "../_shop/load";

type Themed = { theme: StorefrontThemeKey };

/** The parts that the text of the privacy notice and the Cookies page is put in. */
export type LegalParts = {
  /** `updated` is a business date (`YYYY-MM-DD`), `other` the other one of the two pages. `contents` are the headings of a long page. Without a `shop` when it is not configured. */
  Page: ComponentType<Themed & { locale: Locale; shop?: ShopInfo; today?: string; title: string; updated: string; switchHref: string; other: { href: string; label: string }; contents?: { id: string; heading: string }[]; children: ReactNode }>;
  Section: ComponentType<{ id?: string; heading: string; children: ReactNode }>;
  linkClass: string;
  /** What matters most, above the text. */
  noteClass: string;
  /** Less important words. */
  quietClass: string;
};

/** The pages that every look draws. They get their data and never load it, so all looks show the same. */
export type Look = {
  HomePage: ComponentType<Themed & HomeData>;
  ReservePage: ComponentType<Themed & ReserveData>;
  ReviewsPage: ComponentType<Themed & ReviewsData>;
  /** A look without it sends people to its `ReviewsPage`: `classic` has a popup there. */
  WriteReviewPage?: ComponentType<Themed & WriteReviewData>;
  /** Without a `shop` when it is not configured. */
  InfoPage: ComponentType<Themed & InfoData & { kind: "how-it-works" | "about" }>;
  legal: LegalParts;
  /**
   * Become a picker (#1186) and the picker's own page (#1190): the pages are shared, so a look gives only their frames and
   * class names, as for `legal`. `otherLanguage` is the own page's address in the other language, with the same link.
   */
  picker: {
    Page: ComponentType<Themed & PickerData & { children: ReactNode }>;
    OwnPage: ComponentType<Themed & { locale: Locale; shop: ShopInfo; today: string; otherLanguage: string; children: ReactNode }>;
    parts: PickerParts;
  };
  /** Without a `locale` for an address outside the Finnish and English shop, and without a `shop` when it could not be read. */
  NotFoundPage: ComponentType<Themed & { locale?: Locale; shop?: ShopInfo; today?: string }>;
  NoShopPage: ComponentType<Themed & { locale: Locale }>;
};
