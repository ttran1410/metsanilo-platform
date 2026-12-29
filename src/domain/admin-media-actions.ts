import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, ne, notInArray } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, mediaAttachments, mediaAssets, products, shops } from "@/db/schema";
import { DomainError } from "./errors";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { MEDIA_MAX_BYTES, MEDIA_MAX_PER_PRODUCT } from "@/lib/media-limits";
import { removeMedia, storeMedia } from "@/lib/media-storage";

export type AdminMediaMetadataInput = { attachmentId: string; altFi: string; altEn: string };
export type AdminMediaAssetDeletionInput = { assetId: string };
/** `replacementAttachmentId` becomes the main photo when the main one is removed. */
export type AdminMediaAttachmentDeletionInput = { attachmentId: string; replacementAttachmentId?: string };

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type AuditInput = { action: string; entityType: "product" | "page_media"; entityId: string; details: Record<string, unknown> };
/** Written in the transaction of the change it describes, so neither exists without the other (#772). */
const audit = (tx: Transaction, { actor, shop }: AdminActionContext, { details, ...entry }: AuditInput) =>
  tx.insert(auditEntries).values({ id: randomUUID(), shopId: shop.id, actor: actor.email ?? actor.id, ...entry, detailsJson: JSON.stringify(details), createdAt: new Date().toISOString() });

/** Joins an attachment to its asset only when both belong to the same shop, so a malformed reference to another shop's asset reads as missing (#769). */
const sameShopAsset = and(eq(mediaAssets.id, mediaAttachments.assetId), eq(mediaAssets.shopId, mediaAttachments.shopId));

export async function listAdminMedia(database: Database, context: AdminActionContext, input: { productId?: string | null; pageKey?: string | null }) {
  assertAdminActionContext(context);
  if (!input.productId && !input.pageKey) throw new DomainError("VALIDATION_ERROR", "Product or page key is required", 422);
  const condition = input.productId
    ? and(eq(mediaAttachments.shopId, context.shop.id), eq(mediaAttachments.productId, input.productId))
    : and(eq(mediaAttachments.shopId, context.shop.id), eq(mediaAttachments.pageKey, input.pageKey!));
  const rows = await database.select({ attachment: mediaAttachments, asset: mediaAssets }).from(mediaAttachments).innerJoin(mediaAssets, sameShopAsset).where(condition)
    // A page shows its newest picture. Pages from before #753 can still hold older ones.
    .orderBy(...(input.productId ? [asc(mediaAttachments.sortOrder)] : [desc(mediaAssets.createdAt)]));
  return rows.map((row) => ({ ...row.asset, sortOrder: row.attachment.sortOrder, isPrimary: row.attachment.isPrimary, attachmentId: row.attachment.id }));
}

export async function findAdminMediaAttachment(database: Pick<Database, "select">, context: AdminActionContext, attachmentId: string) {
  assertAdminActionContext(context);
  const [row] = await database.select({ attachment: mediaAttachments, asset: mediaAssets }).from(mediaAttachments).innerJoin(mediaAssets, sameShopAsset).where(and(eq(mediaAttachments.id, attachmentId), eq(mediaAttachments.shopId, context.shop.id))).limit(1);
  const productId = row?.attachment.productId;
  if (!productId) throw new DomainError("NOT_FOUND", "Image not found", 404);
  return { ...row, productId };
}

export async function updateAdminMediaMetadata(database: Database, context: AdminActionContext, input: AdminMediaMetadataInput) {
  assertAdminActionContext(context);
  await database.transaction(async (tx) => {
    const { asset, productId } = await findAdminMediaAttachment(tx, context, input.attachmentId);
    await tx.update(mediaAssets).set({ altFi: input.altFi, altEn: input.altEn }).where(and(eq(mediaAssets.id, asset.id), eq(mediaAssets.shopId, context.shop.id)));
    await audit(tx, context, { action: "media.alt_text_updated", entityType: "product", entityId: productId, details: { assetId: asset.id } });
  });
  return { id: input.attachmentId, altFi: input.altFi, altEn: input.altEn };
}

export type AdminMediaReorderInput = { attachmentId: string; attachmentIds: string[] };
export async function reorderAdminMedia(database: Database, context: AdminActionContext, input: AdminMediaReorderInput) {
  assertAdminActionContext(context);
  await database.transaction(async (tx) => {
    const { productId } = await findAdminMediaAttachment(tx, context, input.attachmentId);
    const all = await tx.select({ id: mediaAttachments.id }).from(mediaAttachments).innerJoin(mediaAssets, sameShopAsset).where(and(eq(mediaAttachments.shopId, context.shop.id), eq(mediaAttachments.productId, productId)));
    if (input.attachmentIds.length !== all.length || all.some((item) => !input.attachmentIds.includes(item.id))) throw new DomainError("VALIDATION_ERROR", "Gallery order must include every image", 422);
    for (const [sortOrder, id] of input.attachmentIds.entries()) await tx.update(mediaAttachments).set({ sortOrder }).where(and(eq(mediaAttachments.id, id), eq(mediaAttachments.shopId, context.shop.id), eq(mediaAttachments.productId, productId)));
    await audit(tx, context, { action: "media.reordered", entityType: "product", entityId: productId, details: { attachmentIds: input.attachmentIds } });
  });
  return { reordered: true };
}

/** The lookup is in the caller's transaction, so a photo deleted meanwhile leaves the main photo as it is (#913). */
async function promote(tx: Transaction, context: AdminActionContext, attachmentId: string, productId: string) {
  const ofProduct = and(eq(mediaAttachments.shopId, context.shop.id), eq(mediaAttachments.productId, productId));
  await tx.update(mediaAttachments).set({ isPrimary: false }).where(ofProduct);
  await tx.update(mediaAttachments).set({ isPrimary: true }).where(and(ofProduct, eq(mediaAttachments.id, attachmentId)));
  await audit(tx, context, { action: "media.primary_changed", entityType: "product", entityId: productId, details: { attachmentId } });
}

export async function setAdminMediaPrimary(database: Database, context: AdminActionContext, attachmentId: string) {
  assertAdminActionContext(context);
  await database.transaction(async (tx) => {
    const { productId } = await findAdminMediaAttachment(tx, context, attachmentId);
    await promote(tx, context, attachmentId, productId);
  });
  return { id: attachmentId, isPrimary: true };
}

export async function deleteAdminMediaAsset(database: Database, context: AdminActionContext, input: AdminMediaAssetDeletionInput) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  await database.transaction(async (tx) => {
    const rows = await tx.select({ attachment: mediaAttachments, asset: mediaAssets }).from(mediaAttachments).innerJoin(mediaAssets, sameShopAsset).where(and(eq(mediaAttachments.assetId, input.assetId), eq(mediaAttachments.shopId, shopId)));
    if (!rows.length) throw new DomainError("NOT_FOUND", "Image not found", 404);
    if (rows.some((row) => row.attachment.isPrimary)) throw new DomainError("PRIMARY_MEDIA_REQUIRED", "Choose another primary image before deleting this image", 409);
    const unused = await detach(tx, shopId, [...rows, ...await clearLive(tx, shopId, rows)]);
    await audit(tx, context, { action: "media.deleted", entityType: "product", entityId: rows.find((row) => row.attachment.productId)?.attachment.productId ?? input.assetId, details: { assetId: input.assetId } });
    // Last, so a file that cannot be deleted undoes the rest and the person can try again.
    for (const asset of unused) await removeMedia(asset);
  });
  return { deleted: true, id: input.assetId };
}

export type AdminMediaUploadInput = { productId: string | null; pageKey: string | null; file: File; altFi: string; altEn: string };
/** Shop columns that hold the address of a page's picture. */
const shopImage = (pageKey: string | null, url: string | null) => pageKey === "logo" ? { logoUrl: url } : pageKey === "favicon" ? { faviconUrl: url } : null;

type MediaRow = { attachment: typeof mediaAttachments.$inferSelect; asset: typeof mediaAssets.$inferSelect };

/**
 * Clears the shop's logo or icon address when it belongs to one of the rows about to be removed, and returns the page's other pictures.
 * Those are older ones from before #753 and go too, or one would look live. Removing only an older one leaves the live one alone.
 */
async function clearLive(tx: Transaction, shopId: string, rows: MediaRow[]) {
  const shop = await tx.query.shops.findFirst({ columns: { logoUrl: true, faviconUrl: true }, where: eq(shops.id, shopId) });
  const older: MediaRow[] = [];
  for (const { attachment: { pageKey }, asset } of rows) {
    const live = pageKey === "logo" ? shop?.logoUrl : pageKey === "favicon" ? shop?.faviconUrl : null;
    if (!pageKey || live !== asset.url) continue;
    await tx.update(shops).set(shopImage(pageKey, null)!).where(eq(shops.id, shopId));
    older.push(...await tx.select({ attachment: mediaAttachments, asset: mediaAssets }).from(mediaAttachments).innerJoin(mediaAssets, sameShopAsset).where(and(eq(mediaAttachments.shopId, shopId), eq(mediaAttachments.pageKey, pageKey), notInArray(mediaAttachments.id, rows.map(({ attachment }) => attachment.id)))));
  }
  return older;
}

/** Removes the attachments and returns the assets nothing uses any more. Their files are the caller's to delete. */
async function detach(tx: Transaction, shopId: string, rows: MediaRow[]) {
  const unused = [];
  for (const { attachment, asset } of rows) {
    await tx.delete(mediaAttachments).where(and(eq(mediaAttachments.id, attachment.id), eq(mediaAttachments.shopId, shopId)));
    const [remaining] = await tx.select({ id: mediaAttachments.id }).from(mediaAttachments).where(and(eq(mediaAttachments.assetId, asset.id), eq(mediaAttachments.shopId, shopId))).limit(1);
    if (remaining) continue;
    await tx.delete(mediaAssets).where(and(eq(mediaAssets.id, asset.id), eq(mediaAssets.shopId, shopId)));
    unused.push(asset);
  }
  return unused;
}

/** A page has one picture, so a new one replaces it (#753). A product gets another photo, up to its limit. */
export async function uploadAdminMedia(database: Database, context: AdminActionContext, input: AdminMediaUploadInput) {
  assertAdminActionContext(context);
  if (!input.productId && !input.pageKey) throw new DomainError("VALIDATION_ERROR", "Product or page key is required", 422);
  if (input.file.size > MEDIA_MAX_BYTES) throw new DomainError("VALIDATION_ERROR", "Images must be 2 MB or smaller", 422);
  if (input.productId) {
    const product = await database.query.products.findFirst({ where: and(eq(products.id, input.productId), eq(products.shopId, context.shop.id)) });
    if (!product) throw new DomainError("NOT_FOUND", "Product not found", 404);
  }
  const condition = input.productId ? and(eq(mediaAttachments.shopId, context.shop.id), eq(mediaAttachments.productId, input.productId)) : and(eq(mediaAttachments.shopId, context.shop.id), eq(mediaAttachments.pageKey, input.pageKey!));
  const countPhotos = async (from: Pick<Database, "select">) => {
    const [{ total }] = await from.select({ total: count() }).from(mediaAttachments).innerJoin(mediaAssets, sameShopAsset).where(condition);
    if (input.productId && total >= MEDIA_MAX_PER_PRODUCT) throw new DomainError("MEDIA_LIMIT", `A product can have at most ${MEDIA_MAX_PER_PRODUCT} images`, 409);
    return total;
  };
  // Asked before the file is stored, and again with the write, because another upload can finish in between.
  await countPhotos(database);
  const assetId = randomUUID(); const attachmentId = randomUUID();
  const media = await storeMedia({ pathname: `${input.productId ? `products/${input.productId}` : `pages/${input.pageKey}`}/${input.file.name}`, file: input.file });
  let replaced: Array<typeof mediaAssets.$inferSelect> = [];
  try {
    replaced = await database.transaction(async (tx) => {
      const old = input.pageKey ? await tx.select({ attachment: mediaAttachments, asset: mediaAssets }).from(mediaAttachments).innerJoin(mediaAssets, sameShopAsset).where(condition) : [];
      const unused = await detach(tx, context.shop.id, old);
      const sortOrder = await countPhotos(tx);
      await tx.insert(mediaAssets).values({ id: assetId, shopId: context.shop.id, url: media.url, pathname: media.pathname, mimeType: input.file.type, sizeBytes: input.file.size, altFi: input.altFi, altEn: input.altEn, captionFi: "", captionEn: "", active: true, createdAt: new Date().toISOString() });
      await tx.insert(mediaAttachments).values({ id: attachmentId, shopId: context.shop.id, assetId, productId: input.productId, pageKey: input.pageKey, sortOrder, isPrimary: sortOrder === 0 });
      const image = shopImage(input.pageKey, media.url);
      if (image) await tx.update(shops).set(image).where(eq(shops.id, context.shop.id));
      await audit(tx, context, { action: "media.uploaded", entityType: input.pageKey ? "page_media" : "product", entityId: input.pageKey ?? input.productId!, details: { assetId, sizeBytes: input.file.size, pageKey: input.pageKey, ...(old.length > 0 && { replacedAssetIds: old.map(({ asset }) => asset.id) }) } });
      return unused;
    });
  } catch (error) {
    // Nothing refers to the new file. When this fails too, the file stays behind without an entry.
    await removeMedia(media).catch(() => undefined);
    throw error;
  }
  // Only now: before the commit the old picture could still be the one the shop shows.
  await Promise.allSettled(replaced.map((asset) => removeMedia(asset)));
  return { ...media, id: assetId, altFi: input.altFi, altEn: input.altEn, attachmentId };
}

/**
 * Removes one photo of a product, or the picture of a page. When the main photo has others beside it, `replacementAttachmentId`
 * says which one takes its place, and both happen or neither. The only photo may be removed.
 */
export async function deleteAdminMediaAttachment(database: Database, context: AdminActionContext, input: AdminMediaAttachmentDeletionInput) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  await database.transaction(async (tx) => {
    const [row] = await tx.select({ attachment: mediaAttachments, asset: mediaAssets }).from(mediaAttachments).innerJoin(mediaAssets, sameShopAsset).where(and(eq(mediaAttachments.id, input.attachmentId), eq(mediaAttachments.shopId, shopId))).limit(1);
    if (!row) throw new DomainError("NOT_FOUND", "Media attachment not found", 404);
    const { productId, pageKey, isPrimary } = row.attachment;
    const rows = [row];
    if (productId) {
      const others = await tx.select({ id: mediaAttachments.id }).from(mediaAttachments).innerJoin(mediaAssets, sameShopAsset).where(and(eq(mediaAttachments.shopId, shopId), eq(mediaAttachments.productId, productId), ne(mediaAttachments.id, input.attachmentId)));
      if (input.replacementAttachmentId) {
        // Somebody chose another main photo meanwhile. Promoting this one would undo that.
        if (!isPrimary) throw new DomainError("STALE_VERSION", "The main photo has changed. Look at the photos again.", 409);
        if (!others.some(({ id }) => id === input.replacementAttachmentId)) throw new DomainError("NOT_FOUND", "The photo that should take its place was not found", 404);
        await promote(tx, context, input.replacementAttachmentId, productId);
      } else if (isPrimary && others.length > 0) throw new DomainError("PRIMARY_MEDIA_REQUIRED", "Choose another primary image before deleting this image", 409);
    } else rows.push(...await clearLive(tx, shopId, rows));
    const unused = await detach(tx, shopId, rows);
    await audit(tx, context, { action: "media.deleted", entityType: productId ? "product" : "page_media", entityId: productId ?? pageKey ?? input.attachmentId, details: { attachmentId: input.attachmentId, assetId: row.asset.id } });
    // Last, so a file that cannot be deleted undoes the rest and the person can try again.
    for (const asset of unused) await removeMedia(asset);
  });
  return { deleted: true, id: input.attachmentId, updatedBy: context.actor.email ?? context.actor.id };
}
