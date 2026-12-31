import { isStorefrontThemeKey, resolveStorefrontTheme, type StorefrontThemeKey } from "./storefront-themes";

/** A look is the layout, the fonts and the shapes of the shop; its themes are the colours. One folder per look: `src/app/[locale]/_looks/<key>/`. */
export const STOREFRONT_LOOK_KEYS = ["classic"] as const;
export type StorefrontLookKey = (typeof STOREFRONT_LOOK_KEYS)[number];

export type StorefrontAppearance = { look: StorefrontLookKey; theme: StorefrontThemeKey };

export function resolveStorefrontLook(value: unknown): StorefrontLookKey {
  return STOREFRONT_LOOK_KEYS.find((key) => key === value) ?? "classic";
}

/** The only place that decides how a shop page looks. Anything unknown gives `classic` and `forest-harvest`, never an error. `previewTheme` is `?theme-preview=`. */
export function storefrontAppearance(shop: { storefrontLook?: unknown; storefrontTheme?: unknown } | null | undefined, previewTheme?: unknown): StorefrontAppearance {
  return {
    look: resolveStorefrontLook(shop?.storefrontLook),
    theme: isStorefrontThemeKey(previewTheme) ? previewTheme : resolveStorefrontTheme(shop?.storefrontTheme),
  };
}
