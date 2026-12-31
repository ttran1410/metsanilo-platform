import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, shops, storefrontThemeVersions, users } from "@/db/schema";
import { DomainError } from "./errors";
import { canChooseLook, isFinishedLook, isStorefrontAppearance, storefrontAppearance, type StorefrontAppearance } from "./storefront-looks";
import { env } from "@/lib/env";
import { withoutFields } from "./without-fields";

/** What a request asks for. It is checked here, so no caller can save a theme of another look. */
export type RequestedAppearance = { lookKey: string; themeKey: string };

function knownAppearance({ lookKey, themeKey }: RequestedAppearance): StorefrontAppearance {
  const asked = { lookKey, themeKey };
  if (!isStorefrontAppearance(asked)) throw new DomainError("VALIDATION_ERROR", "Select a look and one of its own themes", 422, { themeKey: "Unsupported look or theme" });
  return asked;
}

function assertCanChoose({ lookKey }: StorefrontAppearance, shop: typeof shops.$inferSelect) {
  if (!canChooseLook(lookKey, storefrontAppearance(shop).lookKey)) throw new DomainError("VALIDATION_ERROR", "Go back to the shop before the redesign in History", 422, { lookKey: "This look cannot be chosen" });
}

/** The columns of an appearance on the shop. */
const onShop = ({ lookKey, themeKey }: StorefrontAppearance) => ({ storefrontLook: lookKey, storefrontTheme: themeKey });

export async function getStorefrontThemeState(database: Database) {
  const shopId = env().SHOP_ID;
  const [shop, versions, staff] = await Promise.all([
    database.query.shops.findFirst({ where: eq(shops.id, shopId) }),
    database
      .select()
      .from(storefrontThemeVersions)
      .where(eq(storefrontThemeVersions.shopId, shopId))
      .orderBy(desc(storefrontThemeVersions.version)),
    database.select({ id: users.id, email: users.email, displayName: users.displayName }).from(users).where(eq(users.shopId, shopId)),
  ]);
  if (!shop) throw new DomainError("NOT_FOUND", "Shop not found", 404);
  const nameOf = (actor: string | null) => staff.find(({ id, email }) => actor !== null && (email === actor || id === actor))?.displayName ?? null;
  // A version of a look that this release does not know cannot be shown or restored.
  const known = versions.flatMap((item) => isStorefrontAppearance(item) ? [item] : []);
  const history = known.filter((item) => item.status === "PUBLISHED" || item.status === "SUPERSEDED")
    .map((item) => ({ ...withoutFields(item, ["publishedBy"]), publishedByName: nameOf(item.publishedBy) }));
  const live = storefrontAppearance(shop);
  return {
    publishedLook: live.lookKey,
    publishedTheme: live.themeKey,
    draft: known.find((item) => item.status === "DRAFT") ?? null,
    versions: history.slice(0, 12),
    /** The newest version of `classic`, also when more than 12 came after it. Null before the very first publish. */
    beforeRedesign: history.find((item) => item.lookKey === "classic") ?? null,
  };
}

export async function saveStorefrontThemeDraft(database: Database, requested: RequestedAppearance, actor: string) {
  const appearance = knownAppearance(requested);
  const shopId = env().SHOP_ID;
  const now = new Date().toISOString();
  return database.transaction(async (tx) => {
    const shop = await tx.query.shops.findFirst({ where: eq(shops.id, shopId) });
    if (!shop) throw new DomainError("NOT_FOUND", "Shop not found", 404);
    assertCanChoose(appearance, shop);
    const existingDraft = await tx.query.storefrontThemeVersions.findFirst({
      where: and(eq(storefrontThemeVersions.shopId, shopId), eq(storefrontThemeVersions.status, "DRAFT")),
      orderBy: desc(storefrontThemeVersions.version),
    });
    let draft;
    if (existingDraft) {
      [draft] = await tx
        .update(storefrontThemeVersions)
        .set({ ...appearance, updatedAt: now })
        .where(and(eq(storefrontThemeVersions.id, existingDraft.id), eq(storefrontThemeVersions.shopId, shopId)))
        .returning();
    } else {
      const latest = await tx.query.storefrontThemeVersions.findFirst({
        where: eq(storefrontThemeVersions.shopId, shopId),
        orderBy: desc(storefrontThemeVersions.version),
      });
      [draft] = await tx
        .insert(storefrontThemeVersions)
        .values({
          id: randomUUID(),
          shopId,
          version: (latest?.version ?? 0) + 1,
          ...appearance,
          status: "DRAFT",
          createdBy: actor,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
    }
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId,
      actor,
      action: "theme.draft_saved",
      entityType: "storefront_theme",
      entityId: draft.id,
      detailsJson: JSON.stringify({ version: draft.version, ...appearance }),
      createdAt: now,
    });
    return draft;
  });
}

/** `reviewed` is the look and theme the person saw: saving a draft keeps its ID, so the ID alone would publish a colleague's choice (#809). */
export async function publishStorefrontThemeDraft(database: Database, draftId: string, reviewed: RequestedAppearance, actor: string) {
  const appearance = knownAppearance(reviewed);
  const shopId = env().SHOP_ID;
  const now = new Date().toISOString();
  return database.transaction(async (tx) => {
    const [shop, draft, published] = await Promise.all([
      tx.query.shops.findFirst({ where: eq(shops.id, shopId) }),
      tx.query.storefrontThemeVersions.findFirst({
        where: and(
          eq(storefrontThemeVersions.id, draftId),
          eq(storefrontThemeVersions.shopId, shopId),
          eq(storefrontThemeVersions.status, "DRAFT"),
          eq(storefrontThemeVersions.lookKey, appearance.lookKey),
          eq(storefrontThemeVersions.themeKey, appearance.themeKey),
        ),
      }),
      tx.query.storefrontThemeVersions.findFirst({
        where: and(eq(storefrontThemeVersions.shopId, shopId), eq(storefrontThemeVersions.status, "PUBLISHED")),
      }),
    ]);
    if (!shop) throw new DomainError("NOT_FOUND", "Shop not found", 404);
    if (!draft) throw new DomainError("STALE_VERSION", "The theme choice changed. Load the page again and check it.", 409);
    assertCanChoose(appearance, shop);
    if (!isFinishedLook(appearance.lookKey)) throw new DomainError("VALIDATION_ERROR", "This look is not finished. You can try it, but not publish it yet.", 422, { lookKey: "This look is not finished" });

    // Drafts start at version 1, so 0 is free for the look the shop had before it ever published one (P9).
    if (!published) {
      await tx.insert(storefrontThemeVersions).values({
        id: randomUUID(),
        shopId,
        version: 0,
        ...storefrontAppearance(shop),
        status: "SUPERSEDED",
        createdBy: actor,
        createdAt: now,
        updatedAt: now,
      });
    }
    await tx
      .update(storefrontThemeVersions)
      .set({ status: "SUPERSEDED", updatedAt: now })
      .where(and(eq(storefrontThemeVersions.shopId, shopId), eq(storefrontThemeVersions.status, "PUBLISHED")));
    await tx
      .update(storefrontThemeVersions)
      .set({ status: "PUBLISHED", publishedBy: actor, publishedAt: now, updatedAt: now })
      .where(and(eq(storefrontThemeVersions.id, draft.id), eq(storefrontThemeVersions.shopId, shopId)));
    await tx.update(shops).set(onShop(appearance)).where(eq(shops.id, shopId));
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId,
      actor,
      action: "theme.published",
      entityType: "storefront_theme",
      entityId: draft.id,
      detailsJson: JSON.stringify({
        version: draft.version,
        before: storefrontAppearance(shop),
        after: appearance,
      }),
      createdAt: now,
    });
    return { ...draft, status: "PUBLISHED" as const, publishedBy: actor, publishedAt: now, updatedAt: now };
  });
}

export async function rollbackStorefrontTheme(database: Database, versionId: string, actor: string) {
  const shopId = env().SHOP_ID;
  const now = new Date().toISOString();
  return database.transaction(async (tx) => {
    const [shop, target, latest] = await Promise.all([
      tx.query.shops.findFirst({ where: eq(shops.id, shopId) }),
      tx.query.storefrontThemeVersions.findFirst({
        where: and(eq(storefrontThemeVersions.id, versionId), eq(storefrontThemeVersions.shopId, shopId)),
      }),
      tx.query.storefrontThemeVersions.findFirst({
        where: eq(storefrontThemeVersions.shopId, shopId),
        orderBy: desc(storefrontThemeVersions.version),
      }),
    ]);
    if (!shop) throw new DomainError("NOT_FOUND", "Shop not found", 404);
    if (!target || !["PUBLISHED", "SUPERSEDED"].includes(target.status)) {
      throw new DomainError("VALIDATION_ERROR", "Only a previously published theme can be restored", 422);
    }
    const appearance = knownAppearance(target);

    await tx
      .update(storefrontThemeVersions)
      .set({ status: "DISCARDED", updatedAt: now })
      .where(and(eq(storefrontThemeVersions.shopId, shopId), eq(storefrontThemeVersions.status, "DRAFT")));
    await tx
      .update(storefrontThemeVersions)
      .set({ status: "SUPERSEDED", updatedAt: now })
      .where(and(eq(storefrontThemeVersions.shopId, shopId), eq(storefrontThemeVersions.status, "PUBLISHED")));
    const [restored] = await tx
      .insert(storefrontThemeVersions)
      .values({
        id: randomUUID(),
        shopId,
        version: (latest?.version ?? 0) + 1,
        ...appearance,
        status: "PUBLISHED",
        createdBy: actor,
        createdAt: now,
        updatedAt: now,
        publishedBy: actor,
        publishedAt: now,
      })
      .returning();
    await tx.update(shops).set(onShop(appearance)).where(eq(shops.id, shopId));
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId,
      actor,
      action: "theme.rolled_back",
      entityType: "storefront_theme",
      entityId: restored.id,
      detailsJson: JSON.stringify({
        restoredFromVersion: target.version,
        version: restored.version,
        before: storefrontAppearance(shop),
        after: appearance,
      }),
      createdAt: now,
    });
    return restored;
  });
}

export async function discardStorefrontThemeDraft(database: Database, draftId: string, actor: string) {
  const shopId = env().SHOP_ID;
  const now = new Date().toISOString();
  return database.transaction(async (tx) => {
    const [draft] = await tx
      .update(storefrontThemeVersions)
      .set({ status: "DISCARDED", updatedAt: now })
      .where(and(
        eq(storefrontThemeVersions.id, draftId),
        eq(storefrontThemeVersions.shopId, shopId),
        eq(storefrontThemeVersions.status, "DRAFT"),
      ))
      .returning();
    if (!draft) throw new DomainError("STALE_VERSION", "The theme choice changed. Load the page again and check it.", 409);
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId,
      actor,
      action: "theme.draft_discarded",
      entityType: "storefront_theme",
      entityId: draft.id,
      detailsJson: JSON.stringify({ version: draft.version, lookKey: draft.lookKey, themeKey: draft.themeKey }),
      createdAt: now,
    });
    return draft;
  });
}

/** The look and theme that staff try before publishing. Null when nothing is chosen. */
export async function getStorefrontDraft(database: Database): Promise<StorefrontAppearance | null> {
  const draft = await database.query.storefrontThemeVersions.findFirst({
    where: and(eq(storefrontThemeVersions.shopId, env().SHOP_ID), eq(storefrontThemeVersions.status, "DRAFT")),
    orderBy: desc(storefrontThemeVersions.version),
    columns: { lookKey: true, themeKey: true },
  });
  return draft && isStorefrontAppearance(draft) ? draft : null;
}
