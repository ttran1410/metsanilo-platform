import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { eq } from "drizzle-orm";
import { createDatabaseConnection, type Database } from "@/db/client";
import { auditEntries, shops } from "@/db/schema";
import type { AdminActionContext } from "@/domain/admin-action-context";
import { createAdminOrderSource, deleteAdminOrderSource, listAdminOrderSources, updateAdminOrderSource } from "@/domain/admin-order-source-actions";
import { createAdminFulfillmentLocation, deleteAdminFulfillmentLocation, updateAdminFulfillmentLocation, type AdminFulfillmentLocationInput } from "@/domain/admin-fulfillment-actions";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-settings-audit-test-"));
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;

const context: AdminActionContext = { actor: { id: "admin-user", role: "ADMIN", shopId: "shop-main", email: "admin@example.com" }, shop: { id: "shop-main" } };
const source = { key: "QA_SRC", labelFi: "QA lähde", labelEn: "QA source", active: true, sortOrder: 5 };
const location: AdminFulfillmentLocationInput = { type: "PICKUP", nameFi: "Nouto A", nameEn: "Pickup A", address: "Tie 1", instructionsFi: "Ohje", instructionsEn: "Instruction", active: true, isDefault: false };

function shopValues(id: string, slug: string) {
  return {
    id, slug, nameFi: "Testikauppa", nameEn: "Test shop", timezone: "Europe/Helsinki", active: true,
    pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00",
  };
}

async function audits() {
  const rows = await database.select().from(auditEntries).where(eq(auditEntries.shopId, "shop-main"));
  return rows.map((row) => ({ ...row, details: JSON.parse(row.detailsJson) }));
}

beforeEach(async () => {
  testNumber += 1;
  const connection = createDatabaseConnection(`file:${join(directory, `test-${testNumber}.db`)}`);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values([shopValues("shop-main", "main"), shopValues("shop-other", "other")]);
});
afterEach(() => closeDatabase());
afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe("order source audit (#624)", () => {
  it("audits create, update, and delete with the actor, entity id, and before/after values", async () => {
    const created = await createAdminOrderSource(database, context, source);
    let entries = await audits();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actor: "admin@example.com", action: "settings.order_source.created", entityType: "order_source", entityId: created.id, details: { after: { key: "QA_SRC", labelFi: "QA lähde", labelEn: "QA source", active: true, sortOrder: 5 } } });

    await updateAdminOrderSource(database, context, created.id, { labelEn: "QA channel", active: false });
    entries = await audits();
    expect(entries).toHaveLength(2);
    expect(entries.find((entry) => entry.action === "settings.order_source.updated")).toMatchObject({ entityId: created.id, details: { before: { labelEn: "QA source", active: true }, after: { labelEn: "QA channel", active: false } } });

    await deleteAdminOrderSource(database, context, created.id);
    entries = await audits();
    expect(entries).toHaveLength(3);
    expect(entries.find((entry) => entry.action === "settings.order_source.deleted")).toMatchObject({ entityId: created.id, details: { before: { key: "QA_SRC", labelEn: "QA channel", active: false } } });
  });

  it("writes no audit when an action fails or changes nothing", async () => {
    const website = (await listAdminOrderSources(database, context)).find((row) => row.key === "WEBSITE")!;
    const created = await createAdminOrderSource(database, context, source);
    await database.delete(auditEntries);

    await expect(createAdminOrderSource(database, context, source)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(updateAdminOrderSource(database, context, "missing", { labelEn: "x" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(updateAdminOrderSource(database, { actor: { ...context.actor, shopId: "shop-other" }, shop: { id: "shop-other" } }, created.id, { labelEn: "x" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(deleteAdminOrderSource(database, context, website.id)).rejects.toMatchObject({ code: "CONFLICT" });
    await updateAdminOrderSource(database, context, created.id, { labelEn: "QA source" });

    expect(await audits()).toHaveLength(0);
  });
});

describe("fulfillment location audit (#624)", () => {
  it("audits create, update including the default switch, and delete", async () => {
    const first = await createAdminFulfillmentLocation(database, context, { ...location, isDefault: true });
    const second = await createAdminFulfillmentLocation(database, context, { ...location, nameEn: "Pickup B" });
    let entries = await audits();
    expect(entries).toHaveLength(2);
    expect(entries.find((entry) => entry.entityId === first.id)).toMatchObject({ actor: "admin@example.com", action: "settings.fulfillment_location.created", entityType: "fulfillment_location", details: { after: { type: "PICKUP", nameEn: "Pickup A", address: "Tie 1", isDefault: true } } });

    await updateAdminFulfillmentLocation(database, context, { id: second.id, values: { isDefault: true } });
    entries = await audits();
    expect(entries).toHaveLength(3);
    expect(entries.find((entry) => entry.action === "settings.fulfillment_location.updated")).toMatchObject({ entityId: second.id, details: { before: { isDefault: false }, after: { isDefault: true }, clearedDefaultIds: [first.id] } });

    await deleteAdminFulfillmentLocation(database, context, first.id);
    entries = await audits();
    expect(entries).toHaveLength(4);
    expect(entries.find((entry) => entry.action === "settings.fulfillment_location.deleted")).toMatchObject({ entityId: first.id, details: { before: { nameEn: "Pickup A", isDefault: false } } });
  });

  it("writes no audit when an action fails or changes nothing", async () => {
    const created = await createAdminFulfillmentLocation(database, context, { ...location, isDefault: true });
    await database.delete(auditEntries);

    await expect(updateAdminFulfillmentLocation(database, context, { id: "missing", values: { nameEn: "x" } })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(deleteAdminFulfillmentLocation(database, context, created.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(deleteAdminFulfillmentLocation(database, context, "missing")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await updateAdminFulfillmentLocation(database, context, { id: created.id, values: { nameEn: "Pickup A" } });

    expect(await audits()).toHaveLength(0);
  });
});
