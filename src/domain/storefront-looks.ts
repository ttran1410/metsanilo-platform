import { STOREFRONT_LOOKS } from "./storefront-look-registry";

/** A look is the layout, the fonts and the shapes of the shop; its themes are the colours. One folder per look: `src/app/[locale]/_looks/<key>/`. */
export type StorefrontLookKey = keyof typeof STOREFRONT_LOOKS;
export type StorefrontThemeKey = (typeof STOREFRONT_LOOKS)[StorefrontLookKey]["themes"][number]["key"];
/** Always both: a theme belongs to its look, and two looks can have a theme with the same key. */
export type StorefrontAppearance = { lookKey: StorefrontLookKey; themeKey: StorefrontThemeKey };

type Look = { name: string; about?: string; unfinished?: true; themes: ReadonlyArray<{ key: StorefrontThemeKey; name: string }> };
const LOOKS: Readonly<Record<StorefrontLookKey, Look>> = STOREFRONT_LOOKS;

export const STOREFRONT_LOOK_KEYS = Object.keys(LOOKS) as StorefrontLookKey[];

export const storefrontLook = (lookKey: StorefrontLookKey) => LOOKS[lookKey];

/** The looks of the redesign that staff can try, and publish when they are finished. */
export const newStorefrontLooks = () => STOREFRONT_LOOK_KEYS.filter((key) => key !== "classic");

/** `classic` can only get another theme while it is live; the way back to it is History. */
export const canChooseLook = (lookKey: StorefrontLookKey, liveLook: StorefrontLookKey) => lookKey !== "classic" || liveLook === "classic";

export const isFinishedLook = (lookKey: StorefrontLookKey) => !LOOKS[lookKey].unfinished;

export function isStorefrontAppearance(value: { lookKey?: unknown; themeKey?: unknown }): value is StorefrontAppearance {
  const { lookKey, themeKey } = value;
  return typeof lookKey === "string" && Object.hasOwn(LOOKS, lookKey) && LOOKS[lookKey as StorefrontLookKey].themes.some(({ key }) => key === themeKey);
}

export const defaultAppearance = (lookKey: StorefrontLookKey): StorefrontAppearance => ({ lookKey, themeKey: LOOKS[lookKey].themes[0].key });

export const sameAppearance = (one: StorefrontAppearance, other: StorefrontAppearance) => one.lookKey === other.lookKey && one.themeKey === other.themeKey;

/** How a shop looks. An unknown look gives `classic` and an unknown theme the first one of its look, never an error. */
export function storefrontAppearance(shop: { storefrontLook?: unknown; storefrontTheme?: unknown } | null | undefined): StorefrontAppearance {
  const lookKey = STOREFRONT_LOOK_KEYS.find((key) => key === shop?.storefrontLook) ?? "classic";
  const appearance = { lookKey, themeKey: shop?.storefrontTheme };
  return isStorefrontAppearance(appearance) ? appearance : defaultAppearance(lookKey);
}

/** "Kirkas, Metsä". The themes of `classic` keep the names that staff know, without a look. */
export function appearanceName({ lookKey, themeKey }: StorefrontAppearance) {
  const { name, themes } = LOOKS[lookKey];
  const theme = themes.find(({ key }) => key === themeKey)?.name ?? themeKey;
  return lookKey === "classic" ? theme : `${name}, ${theme}`;
}
