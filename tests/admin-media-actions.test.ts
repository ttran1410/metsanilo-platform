import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, mediaAssets, mediaAttachments, products, shops } from "@/db/schema";
import { deleteAdminMediaAsset, deleteAdminMediaAttachment } from "@/domain/admin-media-actions";
import { DELETE as deleteMediaAttachment } from "@/app/api/admin/media/route";
import { resetEnvForTests } from "@/lib/env";
import { removeMedia } from "@/lib/media-storage";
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

async function insertAsset(assetId: string, shopId = "shop-main") {
  await database.insert(mediaAssets).values({
    id: assetId,
    shopId,
    url: `https://media.example.test/${assetId}.jpg`,
    pathname: `${assetId}.jpg`,
    mimeType: "image/jpeg",
    sizeBytes: 100,
    altFi: "Kuva",
    altEn: "Image",
    createdAt: new Date().toISOString(),
  });
}

async function insertAttachment(input: { attachmentId: string; assetId: string; productId?: string | null; pageKey?: string | null; isPrimary?: boolean; shopId?: string }) {
  await database.insert(mediaAttachments).values({
    id: input.attachmentId,
    shopId: input.shopId ?? "shop-main",
    assetId: input.assetId,
    productId: input.productId ?? null,
    pageKey: input.pageKey ?? null,
    sortOrder: 0,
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

  it("blocks removing a product's primary attachment without changing records", async () => {
    await insertAsset("asset-primary");
    await insertAttachment({ attachmentId: "attachment-primary", assetId: "asset-primary", productId: "product-main", isPrimary: true });

    await expect(deleteAdminMediaAttachment(database, context, { attachmentId: "attachment-primary" }))
      .rejects.toMatchObject({ code: "PRIMARY_MEDIA_REQUIRED" });
    expect(await database.query.mediaAttachments.findFirst({ where: (table, { eq }) => eq(table.id, "attachment-primary") })).toBeDefined();
    expect(await database.query.mediaAssets.findFirst({ where: (table, { eq }) => eq(table.id, "asset-primary") })).toBeDefined();
    expect(await database.select().from(auditEntries)).toHaveLength(0);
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
