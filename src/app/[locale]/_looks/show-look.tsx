import type { ReactNode } from "react";
import { appearanceName, isFinishedLook, storefrontAppearance, type StorefrontLookKey, type StorefrontThemeKey } from "@/domain/storefront-looks";
import { tryOut } from "../_shop/try-look";
import { TryingBar } from "../_shop/trying-bar";
import { classic } from "./classic";
import type { Look } from "./look";
import { LookStyles } from "./look-styles";
import { sato } from "./sato";

/** An unfinished look can take the pages it does not have yet from `classic`: `{ ...classic, ...look }`. Its styles are loaded below. */
const LOOKS: Record<StorefrontLookKey, Look> = { classic, sato };

/** Draws a page in the shop's look and theme, or in those that staff try. Every shop page goes through here, so none chooses for itself. */
export async function showLook(shop: Parameters<typeof storefrontAppearance>[0], page: (look: Look, theme: StorefrontThemeKey) => ReactNode, preview?: unknown) {
  const live = storefrontAppearance(shop);
  const trying = await tryOut(live, preview);
  const { lookKey, themeKey } = trying?.appearance ?? live;
  return <>
    {trying && <meta name="robots" content="noindex, nofollow" />}
    <LookStyles look={lookKey} />
    {!isFinishedLook(lookKey) && <LookStyles look="classic" />}
    {trying?.bar && <TryingBar name={appearanceName(trying.appearance)} locale={trying.bar} />}
    {page(LOOKS[lookKey], themeKey)}
  </>;
}
