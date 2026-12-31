"use client";

import dynamic from "next/dynamic";
import type { StorefrontLookKey } from "@/domain/storefront-looks";

/**
 * The stylesheet and the fonts of one look. Only `next/dynamic` in a client component keeps them apart: with a normal
 * import, or `next/dynamic` in a server component, Next.js 16 sends the stylesheets of every look to every page.
 */
const STYLES = {
  classic: dynamic(() => import("./classic/styles")),
  sato: dynamic(() => import("./sato/styles")),
} satisfies Record<StorefrontLookKey, unknown>;

export function LookStyles({ look }: { look: StorefrontLookKey }) {
  const Styles = STYLES[look];
  return <Styles />;
}
