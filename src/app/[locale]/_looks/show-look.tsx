import type { ReactNode } from "react";
import { appearanceName, isFinishedLook, storefrontAppearance, type StorefrontLookKey, type StorefrontThemeKey } from "@/domain/storefront-looks";
import { ChatVisitor } from "../_shop/chat-place";
import { countOpening, type Opening } from "../_shop/count-opening";
import { hasChatCookie } from "../_shop/chat-cookie";
import { tryOut } from "../_shop/try-look";
import { TryingBar } from "../_shop/trying-bar";
import { classic } from "./classic";
import type { Look } from "./look";
import { LookStyles } from "./look-styles";
import { sato } from "./sato";

/** An unfinished look can take the pages it does not have yet from `classic`: `{ ...classic, ...look }`. Its styles are loaded below. */
const LOOKS: Record<StorefrontLookKey, Look> = { classic, sato };

/**
 * Draws a page in the shop's look and theme, or in those that staff try. Every shop page goes through here, so none
 * chooses for itself, and each says how its opening is counted. `opening` is null for a page that is never counted:
 * a private page, one that does not exist, the privacy notice and Cookies.
 */
export async function showLook(shop: Parameters<typeof storefrontAppearance>[0], page: (look: Look, theme: StorefrontThemeKey) => ReactNode, { opening, preview }: { opening: Opening | null; preview?: unknown }) {
  const live = storefrontAppearance(shop);
  const trying = await tryOut(live, preview);
  const { lookKey, themeKey } = trying?.appearance ?? live;
  // First the page, because it may send the visitor on to another one, which counts instead.
  const drawn = page(LOOKS[lookKey], themeKey);
  if (opening) await countOpening(opening);
  return <>
    {trying && <meta name="robots" content="noindex, nofollow" />}
    <LookStyles look={lookKey} />
    {!isFinishedLook(lookKey) && <LookStyles look="classic" />}
    {trying?.bar && <TryingBar name={appearanceName(trying.appearance)} locale={trying.bar} />}
    {/* Staff trying a look see the website chat also while it is off, and it saves nothing (#1200). */}
    <ChatVisitor preview={!!trying} wrote={await hasChatCookie()}>{drawn}</ChatVisitor>
  </>;
}
