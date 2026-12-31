import type { ReactNode } from "react";
import { storefrontAppearance, type StorefrontLookKey } from "@/domain/storefront-looks";
import type { StorefrontThemeKey } from "@/domain/storefront-themes";
import { classic } from "./classic";
import type { Look } from "./look";
import { LookStyles } from "./look-styles";

const LOOKS: Record<StorefrontLookKey, Look> = { classic };

/** Draws a page in the shop's look and theme. Every shop page goes through here, so none chooses for itself. */
export function showLook(shop: Parameters<typeof storefrontAppearance>[0], page: (look: Look, theme: StorefrontThemeKey) => ReactNode, previewTheme?: unknown) {
  const { look, theme } = storefrontAppearance(shop, previewTheme);
  return <><LookStyles look={look} />{page(LOOKS[look], theme)}</>;
}
