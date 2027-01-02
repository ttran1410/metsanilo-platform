import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, mediaAssets, mediaAttachments, products, shops, userPermissions } from "@/db/schema";
import { deleteAdminMediaAsset, deleteAdminMediaAttachment, listAdminMedia, reorderAdminMedia, setAdminMediaPrimary, updateAdminMediaMetadata, uploadAdminMedia } from "@/domain/admin-media-actions";
import { getPublicCatalog } from "@/domain/availability";
import { listManagerProducts } from "@/domain/products";
import { DELETE as deleteMediaAttachment, GET as listMediaRoute, POST as uploadMediaRoute } from "@/app/api/admin/media/route";
import { DELETE as deleteMediaAssetRoute, PATCH as patchMediaRoute } from "@/app/api/admin/media/[id]/route";
import { resetEnvForTests } from "@/lib/env";
import { removeMedia, storeMedia } from "@/lib/media-storage";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

vi.mock("@/lib/media-storage", () => ({
  removeMedia: vi.fn(),
  storeMedia: vi.fn(),
}));

const directory = mkdtempSync(join(tmpdir(), "metsanilo-admin-media-test-"));
let database: Database;
let closeDatabase: () => void;
let cookie: string;
let testNumber = 0;
const context = { actor: { id: "admin", shopId: "shop-main", role: "ADMIN" as const, email: "admin@example.test" }, shop: { id: "shop-main" } };

beforeEach(async () => {
  vi.mocked(removeMedia).mockReset();
  vi.mocked(removeMedia).mockResolvedValue();
  const databaseUrl = `file:${join(directory, `test-${++testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-main";
  process.env.MEDIA_STORAGE = "local";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values([
    { id: "shop-main", slug: "main", nameFi: "Test", nameEn: "Test", timezone: "Europe/Helsinki", pickupNameFi: "Test", pickupNameEn: "Test", pickupAddress: "Test", pickupInstructionsFi: "Test", pickupInstructionsEn: "Test", pickupTime: "20:00" },
    { id: "shop-other", slug: "other", nameFi: "Other", nameEn: "Other", timezone: "Europe/Helsinki", pickupNameFi: "Other", pickupNameEn: "Other", pickupAddress: "Other", pickupInstructionsFi: "Other", pickupInstructionsEn: "Other", pickupTime: "20:00" },
  ]);
  await database.insert(products).values([
    { id: "product-main", shopId: "shop-main", code: "MAIN", slug: "main", nameFi: "Test", nameEn: "Test", availableFrom: "2099-01-01", availableThrough: "2099-12-31" },
    { id: "product-other", shopId: "shop-other", code: "OTHER", slug: "other", nameFi: "Other", nameEn: "Other", availableFrom: "2099-01-01", availableThrough: "2099-12-31" },
  ]);
  const session = await provisionAuthenticatedTestUser(database, { id: "admin", shopId: "shop-main", role: "ADMIN", email: "admin@example.test", password: "Disposable-test-password-349!" });
  cookie = session.headers.get("cookie")!;
});

afterEach(() => {
  closeDatabase();
  resetDatabaseForTests();
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));

async function insertAsset(assetId: string, shopId = "shop-main", active = true) {
  await database.insert(mediaAssets).values({
    id: assetId,
    shopId,
    active,
    url: `https://media.example.test/${assetId}.jpg`,
    pathname: `${assetId}.jpg`,
    mimeType: "image/jpeg",
    sizeBytes: 100,
    altFi: "Kuva",
    altEn: "Image",
    createdAt: new Date().toISOString(),
  });
}

async function insertAttachment(input: { attachmentId: string; assetId: string; productId?: string | null; pageKey?: string | null; isPrimary?: boolean; shopId?: string; sortOrder?: number }) {
  await database.insert(mediaAttachments).values({
    id: input.attachmentId,
    shopId: input.shopId ?? "shop-main",
    assetId: input.assetId,
    productId: input.productId ?? null,
    pageKey: input.pageKey ?? null,
    sortOrder: input.sortOrder ?? 0,
    isPrimary: input.isPrimary ?? false,
  });
}

describe("admin media deletion contracts", () => {
  it("deletes the selected non-primary product attachment when asset and attachment IDs differ", async () => {
    await insertAsset("asset-secondary");
    await insertAttachment({ attachmentId: "attachment-secondary", assetId: "asset-secondary", productId: "product-main" });

    const response = await deleteMediaAttachment(new Request("http://localhost/api/admin/media?attachmentId=attachment-secondary", {
      method: "DELETE",
      headers: { cookie },
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { deleted: true, id: "attachment-secondary" } });
    expect(await database.query.mediaAttachments.findFirst({ where: (table, { eq }) => eq(table.id, "attachment-secondary") })).toBeUndefined();
    expect(await database.query.mediaAssets.findFirst({ where: (table, { eq }) => eq(table.id, "asset-secondary") })).toBeUndefined();
    expect(await database.select().from(auditEntries)).toHaveLength(1);
  });

  it("keeps a shared asset and its other attachment when removing one product attachment", async () => {
    await insertAsset("asset-shared");
    await insertAttachment({ attachmentId: "attachment-product", assetId: "asset-shared", productId: "product-main" });
    await insertAttachment({ attachmentId: "attachment-page", assetId: "asset-shared", pageKey: "logo", isPrimary: true });

    await deleteAdminMediaAttachment(database, context, { attachmentId: "attachment-product" });

    expect(await database.query.mediaAttachments.findFirst({ where: (table, { eq }) => eq(table.id, "attachment-product") })).toBeUndefined();
    expect(await database.query.mediaAttachments.findFirst({ where: (table, { eq }) => eq(table.id, "attachment-page") })).toBeDefined();
    expect(await database.query.mediaAssets.findFirst({ where: (table, { eq }) => eq(table.id, "asset-shared") })).toBeDefined();
  });

  it("keeps a failed storage deletion retryable through the API", async () => {
    await insertAsset("asset-cleanup-failure");
    await insertAttachment({ attachmentId: "attachment-cleanup-failure", assetId: "asset-cleanup-failure", productId: "product-main" });
    vi.mocked(removeMedia).mockRejectedValueOnce(new Error("storage unavailable"));

    const failedResponse = await deleteMediaAttachment(new Request("http://localhost/api/admin/media?attachmentId=attachment-cleanup-failure", {
      method: "DELETE",
      headers: { cookie },
    }));
    expect(failedResponse.status).toBe(500);
    expect(await database.query.mediaAttachments.findFirst({ where: (table, { eq }) => eq(table.id, "attachment-cleanup-failure") })).toBeDefined();
    expect(await database.query.mediaAssets.findFirst({ where: (table, { eq }) => eq(table.id, "asset-cleanup-failure") })).toBeDefined();
    expect(await database.select().from(auditEntries)).toHaveLength(0);

    const retryResponse = await deleteMediaAttachment(new Request("http://localhost/api/admin/media?attachmentId=attachment-cleanup-failure", {
      method: "DELETE",
      headers: { cookie },
    }));
    expect(retryResponse.status).toBe(200);
    expect(await database.query.mediaAttachments.findFirst({ where: (table, { eq }) => eq(table.id, "attachment-cleanup-failure") })).toBeUndefined();
  });

  it("does not delete an asset while any of its attachments is primary", async () => {
    await insertAsset("asset-shared");
    await insertAttachment({ attachmentId: "attachment-non-primary", assetId: "asset-shared" });
    await insertAttachment({ attachmentId: "attachment-primary", assetId: "asset-shared", pageKey: "logo", isPrimary: true });

    await expect(deleteAdminMediaAsset(database, context, { assetId: "asset-shared" }))
      .rejects.toMatchObject({ code: "PRIMARY_MEDIA_REQUIRED" });
    expect(await database.query.mediaAttachments.findMany()).toHaveLength(2);
    expect(await database.query.mediaAssets.findFirst({ where: (table, { eq }) => eq(table.id, "asset-shared") })).toBeDefined();
  });

  it("returns not found for missing and foreign-shop attachment IDs", async () => {
    await insertAsset("foreign-asset", "shop-other");
    await insertAttachment({ attachmentId: "foreign-attachment", assetId: "foreign-asset", pageKey: "logo", shopId: "shop-other" });

    await expect(deleteAdminMediaAttachment(database, context, { attachmentId: "missing-attachment" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(deleteAdminMediaAttachment(database, context, { attachmentId: "foreign-attachment" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await database.query.mediaAttachments.findFirst({ where: (table, { eq }) => eq(table.id, "foreign-attachment") })).toBeDefined();
  });

  it("does not resolve or delete a cross-shop asset referenced by a malformed attachment", async () => {
    await insertAsset("foreign-asset", "shop-other");
    await insertAttachment({ attachmentId: "malformed-attachment", assetId: "foreign-asset", productId: "product-main" });

    await expect(deleteAdminMediaAttachment(database, context, { attachmentId: "malformed-attachment" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(deleteAdminMediaAsset(database, context, { assetId: "foreign-asset" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(removeMedia).not.toHaveBeenCalled();
    expect(await database.query.mediaAttachments.findFirst({ where: (table, { eq }) => eq(table.id, "malformed-attachment") })).toBeDefined();
    expect(await database.query.mediaAssets.findFirst({ where: (table, { eq }) => eq(table.id, "foreign-asset") })).toBeDefined();
  });
});

describe("media attachments that point at another shop's asset (#769)", () => {
  // product-main: a valid primary image, a malformed attachment to another shop's active asset, and an inactive
  // local image. The logo page shares the valid asset and also has a malformed attachment.
  beforeEach(async () => {
    await insertAsset("asset-valid");
    await insertAsset("asset-inactive", "shop-main", false);
    await insertAsset("foreign-asset", "shop-other");
    await insertAttachment({ attachmentId: "attachment-valid", assetId: "asset-valid", productId: "product-main", isPrimary: true, sortOrder: 0 });
    await insertAttachment({ attachmentId: "attachment-foreign", assetId: "foreign-asset", productId: "product-main", sortOrder: 1 });
    await insertAttachment({ attachmentId: "attachment-inactive", assetId: "asset-inactive", productId: "product-main", sortOrder: 2 });
    await insertAttachment({ attachmentId: "attachment-logo-foreign", assetId: "foreign-asset", pageKey: "logo", sortOrder: 0 });
    await insertAttachment({ attachmentId: "attachment-logo", assetId: "asset-valid", pageKey: "logo", sortOrder: 1 });
  });

  const patch = (attachmentId: string, body: unknown, headers: Record<string, string> = { cookie }) => patchMediaRoute(
    new Request(`http://localhost/api/admin/media/${attachmentId}`, { method: "PATCH", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ id: attachmentId }) },
  );
  const foreignAsset = () => database.query.mediaAssets.findFirst({ where: (table, { eq }) => eq(table.id, "foreign-asset") });

  it("leaves the foreign asset out of the public catalog and keeps active filtering, order, and primary", async () => {
    const catalog = await getPublicCatalog(database);
    expect(catalog!.media.map((item) => [item.productId ?? "page", item.id, item.isPrimary])).toEqual([
      ["product-main", "asset-valid", true],
      ["page", "asset-valid", false],
    ]);
  });

  it("leaves the foreign asset out of manager products and admin media lists", async () => {
    const [product] = await listManagerProducts(database, ["product-main"], "shop-main");
    expect(product.media.map((item) => [item.attachmentId, item.id, item.isPrimary])).toEqual([
      ["attachment-valid", "asset-valid", true],
      ["attachment-inactive", "asset-inactive", false],
    ]);
    expect((await listAdminMedia(database, context, { productId: "product-main" })).map((item) => item.attachmentId)).toEqual(["attachment-valid", "attachment-inactive"]);
    expect((await listAdminMedia(database, context, { pageKey: "logo" })).map((item) => item.attachmentId)).toEqual(["attachment-logo"]);

    const response = await listMediaRoute(new Request("http://localhost/api/admin/media?productId=product-main", { headers: { cookie } }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.map((item: { attachmentId: string }) => item.attachmentId)).toEqual(["attachment-valid", "attachment-inactive"]);
    expect(JSON.stringify(body)).not.toContain("foreign-asset");
  });

  it("treats the malformed attachment as missing for metadata, primary, and reorder without writing anything", async () => {
    await expect(updateAdminMediaMetadata(database, context, { attachmentId: "attachment-foreign", altFi: "Vieras", altEn: "Foreign" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(setAdminMediaPrimary(database, context, "attachment-foreign")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(reorderAdminMedia(database, context, { attachmentId: "attachment-foreign", attachmentIds: ["attachment-foreign", "attachment-valid", "attachment-inactive"] }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    for (const body of [{ action: "reorder", attachmentIds: "not-a-list" }, { action: "metadata" }]) {
      const response = await patch("attachment-foreign", body);
      expect(response.status).toBe(404);
    }
    for (const body of [{ action: "metadata", altFi: "Vieras", altEn: "Foreign" }, { action: "primary" }, { action: "reorder", attachmentIds: ["attachment-foreign", "attachment-valid", "attachment-inactive"] }]) {
      const response = await patch("attachment-foreign", body);
      expect(response.status).toBe(404);
      expect((await response.json()).code).toBe("NOT_FOUND");
    }
    expect(await foreignAsset()).toMatchObject({ altFi: "Kuva", altEn: "Image" });
    expect(await database.query.mediaAttachments.findFirst({ where: (table, { eq }) => eq(table.id, "attachment-valid") })).toMatchObject({ isPrimary: true, sortOrder: 0 });
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });

  it("still edits, reorders, and promotes valid images in the same gallery", async () => {
    expect((await patch("attachment-valid", { action: "metadata", altFi: "Mustikka", altEn: "Blueberry" })).status).toBe(200);
    expect((await patch("attachment-inactive", { action: "reorder", attachmentIds: ["attachment-inactive", "attachment-valid"] })).status).toBe(200);
    expect((await patch("attachment-inactive", { action: "primary" })).status).toBe(200);

    expect(await database.query.mediaAssets.findFirst({ where: (table, { eq }) => eq(table.id, "asset-valid") })).toMatchObject({ altFi: "Mustikka", altEn: "Blueberry" });
    expect((await listAdminMedia(database, context, { productId: "product-main" })).map((item) => [item.attachmentId, item.isPrimary])).toEqual([
      ["attachment-inactive", true],
      ["attachment-valid", false],
    ]);
    expect((await database.select().from(auditEntries)).map((entry) => entry.action).sort()).toEqual(["media.alt_text_updated", "media.primary_changed", "media.reordered"]);
    expect(await foreignAsset()).toMatchObject({ altFi: "Kuva", altEn: "Image" });
  });

  it("does not count the hidden attachment toward the product image limit", async () => {
    await insertAsset("asset-third");
    await insertAttachment({ attachmentId: "attachment-third", assetId: "asset-third", productId: "product-main", sortOrder: 3 });
    vi.mocked(storeMedia).mockResolvedValue({ url: "https://media.example.test/fourth.jpg", pathname: "products/product-main/fourth.jpg" } as Awaited<ReturnType<typeof storeMedia>>);

    const uploaded = await uploadAdminMedia(database, context, { productId: "product-main", pageKey: null, file: new File(["x"], "fourth.jpg", { type: "image/jpeg" }), altFi: "Neljäs", altEn: "Fourth" });

    const gallery = await listAdminMedia(database, context, { productId: "product-main" });
    expect(gallery.map((item) => item.attachmentId).sort()).toEqual(["attachment-inactive", "attachment-third", "attachment-valid", uploaded.attachmentId].sort());
    expect(gallery.filter((item) => item.isPrimary).map((item) => item.attachmentId)).toEqual(["attachment-valid"]);
  });

  it("checks sign-in and permission before resolving the attachment", async () => {
    expect((await listMediaRoute(new Request("http://localhost/api/admin/media?productId=product-main"))).status).toBe(401);
    expect((await patch("attachment-foreign", { action: "primary" }, {})).status).toBe(401);

    const staff = await provisionAuthenticatedTestUser(database, { id: "staff", shopId: "shop-main", role: "STAFF", email: "staff@example.test", password: "Disposable-test-password-769!" });
    const staffCookie = staff.headers.get("cookie")!;
    await database.insert(userPermissions).values([
      { id: "no-media-read", shopId: "shop-main", userId: "staff", permission: "media.read", granted: false, updatedAt: new Date().toISOString() },
      { id: "no-media-write", shopId: "shop-main", userId: "staff", permission: "media.write", granted: false, updatedAt: new Date().toISOString() },
    ]);
    expect((await listMediaRoute(new Request("http://localhost/api/admin/media?productId=product-main", { headers: { cookie: staffCookie } }))).status).toBe(403);
    expect((await patch("attachment-foreign", { action: "primary" }, { cookie: staffCookie })).status).toBe(403);
    expect((await patch("missing-attachment", { action: "primary" }, { cookie: staffCookie })).status).toBe(403);
  });
});

const gallery = async () => (await listAdminMedia(database, context, { productId: "product-main" })).map((item) => [item.attachmentId, item.isPrimary]);
const audits = async () => (await database.select().from(auditEntries)).map(({ action, actor }) => [action, actor]);
const logoUrl = async () => (await database.query.shops.findFirst({ where: (table, { eq }) => eq(table.id, "shop-main") }))!.logoUrl;
const remove = async (query: string, headers: Record<string, string> = { cookie }) => {
  const response = await deleteMediaAttachment(new Request(`http://localhost/api/admin/media?${query}`, { method: "DELETE", headers }));
  return { status: response.status, ...(await response.json()) };
};
const upload = async (fields: Record<string, string | File>, headers: Record<string, string> = { cookie }) => {
  const form = new FormData();
  for (const [name, value] of Object.entries({ file: new File(["x"], "berry.jpg", { type: "image/jpeg" }), altFi: "Marja", altEn: "Berry", ...fields })) form.set(name, value);
  const response = await uploadMediaRoute(new Request("http://localhost/api/admin/media", { method: "POST", headers, body: form }));
  return { status: response.status, ...(await response.json()) };
};
/** Every write of an audit entry fails, as when the database stops in the middle. */
const failAudits = () => database.run("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_entries BEGIN SELECT RAISE(ABORT, 'audit failed'); END");
const everything = async () => ({ assets: await database.select().from(mediaAssets), attachments: await database.select().from(mediaAttachments), shops: await database.select().from(shops), audits: await audits() });
let stored = 0;

describe("photos of a product and pictures of the shop (#953)", () => {
  beforeEach(async () => {
    stored = 0;
    vi.mocked(storeMedia).mockReset();
    vi.mocked(storeMedia).mockImplementation(async ({ pathname }) => ({ url: `https://media.example.test/new-${++stored}`, pathname }));
    for (const [sortOrder, name] of ["a", "b", "c"].entries()) {
      await insertAsset(`asset-${name}`);
      await insertAttachment({ attachmentId: name, assetId: `asset-${name}`, productId: "product-main", isPrimary: name === "a", sortOrder });
    }
  });

  it.each([["JSON", "application/json", "{}"], ["a broken form", "multipart/form-data; boundary=x", "no form"], ["nothing", undefined, undefined]])("refuses an upload whose body is %s, and stores nothing (#751)", async (_name, type, body) => {
    const before = await everything();
    const response = await uploadMediaRoute(new Request("http://localhost/api/admin/media", { method: "POST", headers: { cookie, ...(type && { "content-type": type }) }, body }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR", correlationId: expect.any(String) });
    expect(storeMedia).not.toHaveBeenCalled();
    expect(await everything()).toEqual(before);
  });

  it("[CAT-11] A berry has at most 4 photos. Who removes the main one chooses the next", async () => {
    expect((await upload({ productId: "product-main" })).status).toBe(200);
    expect(await upload({ productId: "product-main" })).toMatchObject({ status: 409, code: "MEDIA_LIMIT" });
    expect(await gallery()).toHaveLength(4);
    await database.delete(auditEntries);
    const added = (await gallery())[3];
    expect(await remove("attachmentId=a")).toMatchObject({ status: 409, code: "PRIMARY_MEDIA_REQUIRED" });
    expect(await remove("attachmentId=a&replacementAttachmentId=c")).toMatchObject({ status: 200 });
    expect(await gallery()).toEqual([["b", false], ["c", true], added]);
    expect(await audits()).toEqual([["media.primary_changed", "admin"], ["media.deleted", "admin"]]);
  });

  it("removes the only photo without a replacement", async () => {
    for (const id of ["b", "c", "a"]) expect((await remove(`attachmentId=${id}`)).status).toBe(200);
    expect(await gallery()).toEqual([]);
  });

  it("refuses a replacement that is gone, of another product or the photo itself, and changes nothing", async () => {
    await insertAttachment({ attachmentId: "elsewhere", assetId: "asset-b", pageKey: "hero" });
    const before = await everything();
    for (const id of ["gone", "elsewhere", "a"]) expect(await remove(`attachmentId=a&replacementAttachmentId=${id}`), id).toMatchObject({ status: 404, code: "NOT_FOUND" });
    expect(await everything()).toEqual(before);
  });

  it("does not undo a colleague's new main photo", async () => {
    await setAdminMediaPrimary(database, context, "b");
    expect(await remove("attachmentId=a&replacementAttachmentId=c")).toMatchObject({ status: 409, code: "STALE_VERSION" });
    expect(await gallery()).toEqual([["a", false], ["b", true], ["c", false]]);
  });

  it("keeps the main photo when the file of the removed one cannot be deleted", async () => {
    vi.mocked(removeMedia).mockRejectedValueOnce(new Error("storage unavailable"));
    const before = await everything();
    expect((await remove("attachmentId=a&replacementAttachmentId=b")).status).toBe(500);
    expect(await everything()).toEqual(before);
  });

  it("keeps the main photo when the one to promote is deleted meanwhile (#913)", async () => {
    await expect(setAdminMediaPrimary(database, context, "gone")).rejects.toMatchObject({ code: "NOT_FOUND" });
    // Deleted right after it was looked up.
    const transaction = database.transaction.bind(database);
    vi.spyOn(database, "transaction").mockImplementationOnce(async (run, config) => { await deleteAdminMediaAttachment(database, context, { attachmentId: "b" }); return transaction(run, config); });
    await expect(setAdminMediaPrimary(database, context, "b")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await gallery()).toEqual([["a", true], ["c", false]]);
    expect(await audits()).toEqual([["media.deleted", "admin"]]);
  });

  it.each([
    ["alt text", () => updateAdminMediaMetadata(database, context, { attachmentId: "a", altFi: "Uusi", altEn: "New" })],
    ["order", () => reorderAdminMedia(database, context, { attachmentId: "a", attachmentIds: ["c", "b", "a"] })],
    ["main photo", () => setAdminMediaPrimary(database, context, "b")],
    ["product upload", () => uploadAdminMedia(database, context, { productId: "product-main", pageKey: null, file: new File(["x"], "d.jpg", { type: "image/jpeg" }), altFi: "x", altEn: "x" })],
    ["logo upload", () => uploadAdminMedia(database, context, { productId: null, pageKey: "logo", file: new File(["x"], "d.jpg", { type: "image/jpeg" }), altFi: "x", altEn: "x" })],
  ])("changes nothing when the audit entry of the %s fails (#772)", async (_name, run) => {
    await failAudits();
    const before = await everything();
    await expect(run()).rejects.toThrow();
    expect(await everything()).toEqual(before);
    // A stored file nothing refers to is deleted again.
    expect(vi.mocked(removeMedia).mock.calls.map(([media]) => media.url)).toEqual(vi.mocked(storeMedia).mock.calls.length ? ["https://media.example.test/new-1"] : []);
  });

  it("writes nothing when the file cannot be stored", async () => {
    vi.mocked(storeMedia).mockRejectedValueOnce(new Error("storage unavailable"));
    const before = await everything();
    expect((await upload({ productId: "product-main" })).status).toBe(500);
    expect(await everything()).toEqual(before);
  });

  it("stops at four photos, also when another upload finishes first", async () => {
    vi.mocked(storeMedia).mockImplementationOnce(async ({ pathname }) => {
      await insertAttachment({ attachmentId: "fourth", assetId: "asset-b", productId: "product-main", sortOrder: 3 });
      return { url: "https://media.example.test/late", pathname };
    });
    expect(await upload({ productId: "product-main" })).toMatchObject({ status: 409, code: "MEDIA_LIMIT" });
    expect(await gallery()).toHaveLength(4);
    expect(removeMedia).toHaveBeenCalledWith(expect.objectContaining({ url: "https://media.example.test/late" }));
    expect((await upload({ productId: "product-main" })).status).toBe(409);
    expect(storeMedia).toHaveBeenCalledTimes(1);
  });

  it("replaces the logo and deletes the old file, unless a product still uses it", async () => {
    await upload({ pageKey: "logo" });
    await upload({ pageKey: "logo" });
    expect(await logoUrl()).toBe("https://media.example.test/new-2");
    expect((await listAdminMedia(database, context, { pageKey: "logo" })).map(({ url }) => url)).toEqual(["https://media.example.test/new-2"]);
    expect(vi.mocked(removeMedia).mock.calls.map(([media]) => media.url)).toEqual(["https://media.example.test/new-1"]);

    await insertAttachment({ attachmentId: "shared", assetId: "asset-b", pageKey: "favicon" });
    await upload({ pageKey: "favicon" });
    expect(await gallery()).toContainEqual(["b", false]);
    expect(removeMedia).toHaveBeenCalledTimes(1);
  });

  it("keeps the new logo when the old file cannot be deleted", async () => {
    await upload({ pageKey: "logo" });
    vi.mocked(removeMedia).mockRejectedValueOnce(new Error("storage unavailable"));
    expect((await upload({ pageKey: "logo" })).status).toBe(200);
    expect(await logoUrl()).toBe("https://media.example.test/new-2");
  });

  it("leaves the live logo alone when an older one is removed, and clears it with the live one (#753)", async () => {
    // Two logos, as uploads before #953 left them.
    const old = async (name: string) => {
      await insertAsset(`logo-${name}`);
      await insertAttachment({ attachmentId: `logo-${name}`, assetId: `logo-${name}`, pageKey: "logo", isPrimary: name === "old", sortOrder: name === "old" ? 0 : 1 });
      await database.update(mediaAssets).set({ createdAt: name === "old" ? "2026-01-01T00:00:00.000Z" : "2026-02-01T00:00:00.000Z" }).where(eq(mediaAssets.id, `logo-${name}`));
    };
    await old("old");
    await old("live");
    await database.update(shops).set({ logoUrl: "https://media.example.test/logo-live.jpg" });
    expect((await listAdminMedia(database, context, { pageKey: "logo" }))[0].attachmentId).toBe("logo-live");
    await remove("attachmentId=logo-old");
    expect(await logoUrl()).toBe("https://media.example.test/logo-live.jpg");

    await old("old");
    await remove("attachmentId=logo-live");
    expect(await logoUrl()).toBeNull();
    expect(await listAdminMedia(database, context, { pageKey: "logo" })).toEqual([]);
  });

  it.each([["logo", "logoUrl"], ["favicon", "faviconUrl"]] as const)("clears the %s address only with its own file when deleting by asset (#753)", async (pageKey, column) => {
    const removeAsset = async (id: string) => (await deleteMediaAssetRoute(new Request(`http://localhost/api/admin/media/${id}`, { method: "DELETE", headers: { cookie } }), { params: Promise.resolve({ id }) })).status;
    const address = async () => (await database.query.shops.findFirst({ where: eq(shops.id, "shop-main") }))![column];
    // As uploads before #953 left them: the oldest one is marked main, the newest one is live.
    for (const [sortOrder, name] of ["oldest", "older", "live"].entries()) {
      await insertAsset(name);
      await insertAttachment({ attachmentId: `page-${name}`, assetId: name, pageKey, isPrimary: sortOrder === 0, sortOrder });
    }
    const live = "https://media.example.test/live.jpg";
    await database.update(shops).set({ [column]: live }).where(eq(shops.id, "shop-main"));

    expect(await removeAsset("asset-b")).toBe(200);
    expect(await removeAsset("older")).toBe(200);
    expect(await address()).toBe(live);

    const before = await everything();
    vi.mocked(removeMedia).mockRejectedValueOnce(new Error("storage unavailable"));
    expect(await removeAsset("live")).toBe(500);
    expect(await everything()).toEqual(before);

    expect(await removeAsset("live")).toBe(200);
    expect(await address()).toBeNull();
    // Otherwise the oldest one would look live in Settings.
    expect(await listAdminMedia(database, context, { pageKey })).toEqual([]);
  });

  it("refuses wrong input and people without the permission", async () => {
    const at = 2 * 1024 * 1024;
    const file = (size: number, type = "image/jpeg") => new File([new Uint8Array(size)], "berry", { type });
    expect(await upload({ productId: "product-main", altEn: " " })).toMatchObject({ status: 422, fieldErrors: { altEn: expect.any(String) } });
    expect(await upload({ productId: "product-main", altFi: "x".repeat(241) })).toMatchObject({ status: 422, fieldErrors: { altFi: expect.any(String) } });
    expect((await upload({ productId: "product-main", file: file(at + 1) })).status).toBe(422);
    expect((await upload({ productId: "product-main", file: file(10, "image/heic") })).status).toBe(422);
    expect((await upload({ productId: "product-main", file: file(at) })).status).toBe(200);
    expect((await remove("replacementAttachmentId=b")).status).toBe(422);

    expect((await remove("attachmentId=b", {})).status).toBe(401);
    expect((await upload({ pageKey: "logo" }, {})).status).toBe(401);
    const staff = await provisionAuthenticatedTestUser(database, { id: "staff", shopId: "shop-main", role: "STAFF", email: "staff@example.test", password: "Disposable-test-password-953!" });
    await database.insert(userPermissions).values({ id: "no-media-write", shopId: "shop-main", userId: "staff", permission: "media.write", granted: false, updatedAt: new Date().toISOString() });
    const headers = { cookie: staff.headers.get("cookie")! };
    expect((await remove("attachmentId=a&replacementAttachmentId=b", headers)).status).toBe(403);
    expect((await upload({ pageKey: "logo" }, headers)).status).toBe(403);
  });
});
