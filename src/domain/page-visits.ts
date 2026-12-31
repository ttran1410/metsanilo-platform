import { and, eq, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { pageVisitCounts, products, shops } from "@/db/schema";
import { env } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";

type Counts = typeof pageVisitCounts.$inferSelect;
export type VisitPage = Counts["page"];
export type VisitSource = Counts["source"];

/** `?from=` in the links that the shop shares. */
const SHARED_LINKS: Record<string, VisitSource> = { facebook: "FACEBOOK", instagram: "INSTAGRAM", whatsapp: "WHATSAPP", sms: "SMS" };
const SITES: [RegExp, VisitSource][] = [
  [/(^|\.)facebook\.com$/, "FACEBOOK"],
  [/(^|\.)instagram\.com$/, "INSTAGRAM"],
  [/(^|\.)whatsapp\.com$/, "WHATSAPP"],
  // The search, and its app on Android. Not Gmail or other services of Google.
  [/^(www\.)?google(\.com?)?\.[a-z]{2,3}$|^com\.google\.android\.googlequicksearchbox$/, "GOOGLE"],
];

/** Every browser of a person starts like this; most programs and link previews do not. CUBOT is a phone. */
const isBrowser = (userAgent: string) => /^(Mozilla|Opera)\//.test(userAgent)
  && !/(?<!cu)bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|facebookcatalog|meta-external|google-|googleother|monitor/i.test(userAgent);

const hostOf = (address: string | null) => {
  try {
    return new URL(address ?? "").hostname;
  } catch {
    return null;
  }
};

/**
 * Where an opening came from, or null when it does not count: a robot, a link preview, a browser that loads the page
 * before anybody opens it, or a browser with a staff sign-in, which try-outs of a look also need. Reads the headers
 * and keeps nothing of them.
 */
export function visitSource(headers: Pick<Headers, "get">, from?: unknown): VisitSource | null {
  if (!isBrowser(headers.get("user-agent") ?? "")) return null;
  if (/prefetch|prerender/.test(`${headers.get("sec-purpose")} ${headers.get("purpose")}`)) return null;
  if (/(^|;\s*)(__Secure-)?better-auth\.session_token=/.test(headers.get("cookie") ?? "")) return null;
  const site = hostOf(headers.get("referer"));
  // Before `?from=`, because the address keeps it when somebody goes on inside the shop. Older browsers send no `sec-fetch-site`.
  if (headers.get("sec-fetch-site") === "same-origin" || (site && site === hostOf(`http://${headers.get("x-forwarded-host") ?? headers.get("host")}`))) return "INSIDE";
  const shared = typeof from === "string" ? from.toLowerCase() : "";
  if (Object.hasOwn(SHARED_LINKS, shared)) return SHARED_LINKS[shared];
  return site ? SITES.find(([pattern]) => pattern.test(site))?.[1] ?? "OTHER_SITE" : "UNKNOWN";
}

/** Adds one to the total of the shop's day. Does nothing while the shop does not count. */
export async function countVisit(database: Database, { page, source, productId }: { page: VisitPage; source: VisitSource; /** As the link has it. */ productId?: string }, now = new Date()) {
  const { SHOP_ID } = env();
  const [shop] = await database.select({ timezone: shops.timezone, counting: shops.visitCountingEnabled }).from(shops).where(eq(shops.id, SHOP_ID));
  if (!shop?.counting) return;
  // Only a berry of this shop, so nobody can write anything else into the table through a link.
  const [berry] = productId ? await database.select({ id: products.id }).from(products).where(and(eq(products.id, productId), eq(products.shopId, SHOP_ID))) : [];
  // One statement, so openings at the same moment all count.
  await database.insert(pageVisitCounts)
    .values({ shopId: SHOP_ID, day: todayInTimezone(shop.timezone, now), page, source, productId: berry?.id ?? "", visits: 1 })
    .onConflictDoUpdate({
      target: [pageVisitCounts.shopId, pageVisitCounts.day, pageVisitCounts.page, pageVisitCounts.source, pageVisitCounts.productId],
      set: { visits: sql`${pageVisitCounts.visits} + 1` },
    });
}
