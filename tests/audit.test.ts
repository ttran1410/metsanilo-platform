import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabaseConnection, type Database } from "@/db/client";
import { migrate } from "drizzle-orm/libsql/migrator";
import { auditEntries, customers, shops, users } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import {
  exportAuditEntries,
  getAuditCategory,
  getAuditSeverity,
  listAuditEntries,
  type FormattedAuditItem,
  parseAuditDiff,
} from "@/domain/audit";

const EVERYTHING = { customers: true, orders: true, pickers: true, waitingList: true, inbox: true, purchases: true };
const directory = mkdtempSync(join(tmpdir(), "metsanilo-audit-test-"));
let databaseUrl = "";
let database: Database;
let closeDatabase: () => void;

describe("Security & Audit Engine", () => {
  beforeEach(async () => {
    databaseUrl = `file:${join(directory, `test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`)}`;
    process.env.TURSO_DATABASE_URL = databaseUrl;
    process.env.SHOP_ID = "shop-main";
    resetEnvForTests();
    const connection = createDatabaseConnection(databaseUrl);
    database = connection.database;
    closeDatabase = connection.close;
    await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });

    await database.insert(shops).values({
      id: "shop-main",
      slug: "main",
      nameFi: "Testikauppa",
      nameEn: "Test Shop",
      timezone: "Europe/Helsinki",
      active: true,
      pickupNameFi: "Nouto",
      pickupNameEn: "Pickup",
      pickupAddress: "Torikatu 1",
      pickupInstructionsFi: "Ohje",
      pickupInstructionsEn: "Instruction",
      pickupTime: "20:00",
    });

    await database.insert(users).values({
      id: "usr_admin",
      shopId: "shop-main",
      email: "admin@metsanilo.fi",
      displayName: "Juho Metsä",
      role: "ADMIN",
      active: true,
      createdAt: new Date().toISOString(),
    });
  });

  afterEach(() => {
    if (closeDatabase) closeDatabase();
  });

  afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it.each([
    ["user.role_updated", "HIGH"],
    ["user.permission_granted", "HIGH"],
    ["user.permission_revoked", "HIGH"],
    ["user.permissions_reset_to_default", "HIGH"],
    ["user.password_changed", "HIGH"],
    ["user.temporary_password_issued", "HIGH"],
    ["customer.anonymized", "HIGH"],
    ["order.permanently_deleted", "HIGH"],
    ["user.grant_permission", "HIGH"],
    ["customer.anonymize", "HIGH"],
    ["orders.export", "HIGH"],
    ["order.pricing_updated", "MEDIUM"],
    ["order.refund_recorded", "MEDIUM"],
    ["order.delivery_fee_set", "MEDIUM"],
    ["sold_out.set", "MEDIUM"],
    ["order.price_override", "MEDIUM"],
    ["order.refund", "MEDIUM"],
    ["order.status_changed", "STANDARD"],
    ["user.profile_updated", "STANDARD"],
    ["order.note_added", "STANDARD"],
  ] as const)("classifies %s as %s", (action, severity) => {
    expect(getAuditSeverity(action)).toBe(severity);
  });

  it("marks emitted role and permission changes as high risk in the exported file", async () => {
    const now = new Date().toISOString();
    await database.insert(auditEntries).values(["user.role_updated", "user.permission_granted", "user.profile_updated"].map((action, index) => ({
      id: `aud_role_${index}`, shopId: "shop-main", actor: "usr_admin", action, entityType: "user", entityId: "usr_staff", detailsJson: "{}", createdAt: now,
    })));

    const high: string[] = [];
    for await (const batch of exportAuditEntries(database, EVERYTHING)) high.push(...batch.filter(({ severity }) => severity === "HIGH").map(({ action }) => action));
    expect(high.sort()).toEqual(["user.permission_granted", "user.role_updated"]);
  });

  it("filters, counts, and paginates in the database with a stable order and shop scope", async () => {
    await database.insert(shops).values({
      id: "shop-other", slug: "other", nameFi: "Muu", nameEn: "Other", timezone: "Europe/Helsinki", active: true,
      pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Katu 2", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00",
    });
    await database.insert(customers).values({ id: "cus_1", shopId: "shop-main", name: "Aino Asiakas", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" });
    const sameInstant = new Date(Date.now() - 60_000).toISOString();
    const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    const row = (id: string, overrides: Partial<typeof auditEntries.$inferInsert> = {}) => ({
      id, shopId: "shop-main", actor: "usr_admin", action: "order.note_added", entityType: "order", entityId: "ord_1", detailsJson: "{}", createdAt: sameInstant, ...overrides,
    });
    await database.insert(auditEntries).values([
      row("aud_a"), row("aud_c"), row("aud_b"),
      row("aud_cust", { action: "customer.anonymized", entityType: "customer", entityId: "cus_1" }),
      row("aud_theme", { action: "theme.published", entityType: "theme", entityId: "thm_1", actor: "system" }),
      row("aud_pct", { detailsJson: JSON.stringify({ summary: "Discount 100% applied" }) }),
      row("aud_under", { detailsJson: JSON.stringify({ summary: "Discount 1000 applied" }), actor: "ops@metsanilo.fi" }),
      row("aud_old", { action: "user.role_updated", entityType: "user", entityId: "usr_admin", createdAt: old }),
      row("aud_other_shop", { shopId: "shop-other", action: "customer.anonymized", actor: "intruder" }),
    ]);

    const firstPage = await listAuditEntries(database, EVERYTHING, { page: 1, limit: 2, category: "ORDERS" });
    const secondPage = await listAuditEntries(database, EVERYTHING, { page: 2, limit: 2, category: "ORDERS" });
    expect(firstPage.total).toBe(5);
    expect(firstPage.totalPages).toBe(3);
    expect([...firstPage.items, ...secondPage.items].map((item) => item.id)).toEqual(["aud_under", "aud_pct", "aud_c", "aud_b"]);

    const recent = await listAuditEntries(database, EVERYTHING, { category: "CUSTOMERS", dateRange: "7d" });
    expect(recent.items.map((item) => item.id)).toEqual(["aud_cust"]);
    expect(recent.items[0]?.targetInfo.label).toBe("Aino Asiakas");
    expect((await listAuditEntries(database, EVERYTHING, { category: "SYSTEM" })).items.map((item) => item.id)).toEqual(["aud_theme"]);
    expect((await listAuditEntries(database, EVERYTHING, { dateRange: "all", category: "USERS" })).items.map((item) => item.id)).toEqual(["aud_old"]);
    expect((await listAuditEntries(database, EVERYTHING, { dateRange: "7d", category: "USERS" })).total).toBe(0);

    expect((await listAuditEntries(database, EVERYTHING, { search: "100%" })).items.map((item) => item.id)).toEqual(["aud_pct"]);
    expect((await listAuditEntries(database, EVERYTHING, { search: "DISCOUNT" })).total).toBe(2);
    expect((await listAuditEntries(database, EVERYTHING, { search: "ops@metsanilo", actor: "ops@metsanilo.fi" })).items.map((item) => item.id)).toEqual(["aud_under"]);

    const all = await listAuditEntries(database, EVERYTHING, { limit: 100 });
    expect(all.total).toBe(8);
    expect(all.items.some((item) => item.id === "aud_other_shop")).toBe(false);
    expect(all.actors).toEqual([{ value: "usr_admin", label: "Juho Metsä" }, { value: "ops@metsanilo.fi", label: "ops" }, { value: "system", label: "System" }]);
  });

  it("resolves ID and email actors to current shop users while keeping the recorded actor", async () => {
    await database.insert(shops).values({
      id: "shop-other", slug: "other", nameFi: "Muu", nameEn: "Other", timezone: "Europe/Helsinki", active: true,
      pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Katu 2", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00",
    });
    await database.insert(users).values({ id: "usr_outsider", shopId: "shop-other", email: "outsider@metsanilo.fi", displayName: "Other Shop", role: "ADMIN", active: true, createdAt: new Date().toISOString() });
    const actors = ["usr_admin", "Admin@Metsanilo.fi", "gone@metsanilo.fi", "system", "outsider@metsanilo.fi"];
    await database.insert(auditEntries).values(actors.map((actor, index) => ({
      id: `aud_actor_${index}`, shopId: "shop-main", actor, action: "product.updated", entityType: "product", entityId: "prd_1", detailsJson: "{}",
      createdAt: new Date(Date.now() - index * 1000).toISOString(),
    })));

    // The exported file has the name and the email apart; the list has only `actorInfo` (#963).
    const items: FormattedAuditItem[] = (await exportAuditEntries(database, EVERYTHING).next()).value!;
    // One person is one choice, and choosing them finds the entries that name them by email too.
    expect((await listAuditEntries(database, EVERYTHING)).actors.filter(({ label }) => label === "Juho Metsä")).toEqual([{ value: "usr_admin", label: "Juho Metsä" }]);
    expect((await listAuditEntries(database, EVERYTHING, { actor: "usr_admin" })).items.map(({ id }) => id)).toEqual(["aud_actor_0", "aud_actor_1"]);
    expect((await listAuditEntries(database, EVERYTHING, { search: "juho" })).items.map(({ id }) => id)).toEqual(["aud_actor_0", "aud_actor_1"]);
    expect((await listAuditEntries(database, EVERYTHING, { search: "Other Shop" })).total).toBe(0);
    const byActor = new Map(items.map((item) => [item.actor, item]));
    for (const actor of ["usr_admin", "Admin@Metsanilo.fi"]) {
      expect(byActor.get(actor)).toMatchObject({ actor, actorDisplayName: "Juho Metsä", actorEmail: "admin@metsanilo.fi", actorInfo: { name: "Juho Metsä", type: "STAFF" } });
    }
    expect(byActor.get("gone@metsanilo.fi")).toMatchObject({ actorDisplayName: "gone@metsanilo.fi", actorEmail: undefined, actorInfo: { name: "gone", type: "STAFF" } });
    expect(byActor.get("system")).toMatchObject({ actorDisplayName: "system", actorInfo: { name: "System", type: "SYSTEM" } });
    expect(byActor.get("outsider@metsanilo.fi")).toMatchObject({ actorDisplayName: "outsider@metsanilo.fi", actorEmail: undefined });
  });

  it("exports every matching entry past 10,000 rows", async () => {
    const base = Date.now() - 60_000;
    for (let start = 0; start < 10_001; start += 1000) {
      await database.insert(auditEntries).values(Array.from({ length: Math.min(1000, 10_001 - start) }, (_, offset) => ({
        id: `aud_${String(start + offset).padStart(5, "0")}`, shopId: "shop-main", actor: "system", action: "order.note_added", entityType: "order", entityId: "ord_1", detailsJson: "{}",
        createdAt: new Date(base - (start + offset)).toISOString(),
      })));
    }
    let exported = 0;
    for await (const batch of exportAuditEntries(database, EVERYTHING, { category: "ORDERS" })) exported += batch.length;
    expect(exported).toBe(10_001);
  }, 30_000);

  it.each([[5, 5], [6, 5], [7, 5], [4, 1]])("exports %i entries with equal timestamps in batches of %i without gaps or repeats", async (count, batchSize) => {
    const createdAt = new Date(Date.now() - 60_000).toISOString();
    await database.insert(auditEntries).values(Array.from({ length: count }, (_, index) => ({
      id: `aud_${index}`, shopId: "shop-main", actor: "system", action: "order.note_added", entityType: "order", entityId: "ord_1", detailsJson: "{}", createdAt,
    })));
    const ids: string[] = [];
    for await (const batch of exportAuditEntries(database, EVERYTHING, {}, batchSize)) ids.push(...batch.map((item) => item.id));
    expect(ids).toEqual(Array.from({ length: count }, (_, index) => `aud_${count - 1 - index}`));
  });

  it("keeps an export consistent when entries are written between batches", async () => {
    await database.insert(auditEntries).values(Array.from({ length: 4 }, (_, index) => ({
      id: `aud_${index}`, shopId: "shop-main", actor: "system", action: "order.note_added", entityType: "order", entityId: "ord_1", detailsJson: "{}",
      createdAt: new Date(Date.now() - (10 - index) * 1000).toISOString(),
    })));
    const ids: string[] = [];
    for await (const batch of exportAuditEntries(database, EVERYTHING, {}, 2)) {
      ids.push(...batch.map((item) => item.id));
      await database.insert(auditEntries).values({ id: `aud_new_${ids.length}`, shopId: "shop-main", actor: "system", action: "order.note_added", entityType: "order", entityId: "ord_1", detailsJson: "{}", createdAt: new Date().toISOString() });
    }
    expect(ids).toEqual(["aud_3", "aud_2", "aud_1", "aud_0"]);
  });

  it("hides a picker's details from a reader without pickers.read, files it under Pickers and marks a deletion high (#1185)", async () => {
    await database.insert(auditEntries).values(["picker.status_changed", "picker.deleted"].map((action, index) => ({
      id: `aud_picker_${index}`, shopId: "shop-main", actor: "usr_admin", action, entityType: "picker", entityId: "picker-1", detailsJson: JSON.stringify({ changedFields: ["status"], from: "NEW", to: "TEAM" }), createdAt: new Date(Date.now() + index).toISOString(),
    })));
    const diffOf = async (pickers: boolean) => (await listAuditEntries(database, { ...EVERYTHING, pickers }, { category: "PICKERS", limit: 10 })).items.map(({ diff }) => diff.hidden ?? false);
    expect(await diffOf(true)).toEqual([false, false]);
    expect(await diffOf(false)).toEqual([true, true]);
    expect(getAuditCategory("picker")).toBe("PICKERS");
    expect(getAuditSeverity("picker.deleted")).toBe("HIGH");
  });

  it("classifies audit category correctly", () => {
    expect(getAuditCategory("order")).toBe("ORDERS");
    expect(getAuditCategory("user")).toBe("USERS");
    expect(getAuditCategory("customer")).toBe("CUSTOMERS");
    expect(getAuditCategory("availability")).toBe("AVAILABILITY");
  });

  it("parses before and after state diffs from detailsJson", () => {
    const json = JSON.stringify({
      summary: "Manual price override applied",
      reason: "Discount agreed for 50L bulk order",
      before: { finalTotalCents: 4500 },
      after: { finalTotalCents: 3500 },
    });

    const diff = parseAuditDiff(json);
    expect(diff.summary).toBe("Manual price override applied");
    expect(diff.reason).toBe("Discount agreed for 50L bulk order");
    expect(diff.changes).toHaveLength(1);
    expect(diff.changes?.[0]).toEqual({
      field: "finalTotalCents",
      oldVal: 4500,
      newVal: 3500,
    });
  });

  it("extracts correlationId and trace metadata correctly", () => {
    const json = JSON.stringify({
      summary: "Customer consent updated",
      correlationId: "req_audit_trace_987",
      consentMarketing: true,
    });

    const diff = parseAuditDiff(json);
    expect(diff.correlationId).toBe("req_audit_trace_987");
    expect(diff.summary).toBe("Customer consent updated");
  });

  it("fetches filtered audit entries with the name of the person", async () => {
    const now = new Date().toISOString();
    const earlier = new Date(Date.now() - 1000).toISOString();
    await database.insert(auditEntries).values([
      {
        id: "aud_1",
        shopId: "shop-main",
        actor: "usr_admin",
        action: "user.grant_permission",
        entityType: "user",
        entityId: "usr_staff",
        detailsJson: JSON.stringify({ summary: "Granted orders.export" }),
        createdAt: now,
      },
      {
        id: "aud_2",
        shopId: "shop-main",
        actor: "usr_admin",
        action: "order.price_override",
        entityType: "order",
        entityId: "R-9102",
        detailsJson: JSON.stringify({ summary: "Price override" }),
        createdAt: earlier,
      },
    ]);

    const result = await listAuditEntries(database, EVERYTHING, { page: 1, limit: 10 });
    expect(result.items).toHaveLength(2);
    expect(result.items[0]?.actorInfo.name).toBe("Juho Metsä");
    const [exported] = (await exportAuditEntries(database, EVERYTHING).next()).value!;
    expect(exported).toMatchObject({ actorDisplayName: "Juho Metsä", severity: "HIGH" });
  });
});
