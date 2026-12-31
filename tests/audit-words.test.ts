import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inArray } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabaseConnection, type Database } from "@/db/client";
import { auditEntries, availability, customers, orders, packages, products, shops } from "@/db/schema";
import { exportAuditEntries, listAuditEntries, parseAuditDiff } from "@/domain/audit";
import { AUDIT_ACTION_TITLES, AUDIT_VIEW_ACTIONS, auditActionTitle } from "@/domain/audit-actions";
import { resetEnvForTests } from "@/lib/env";

// #959: an audit log people can read.
const EVERYTHING = { customers: true, orders: true, pickers: true, waitingList: true, inbox: true, purchases: true };
const NOW = "2026-12-28T09:31:08.000Z";

describe("titles", () => {
  it("has a title for every action the code writes", () => {
    const files = ["src/domain", "src/lib"].flatMap((folder) => readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts")).map((name) => readFileSync(join(folder, name), "utf8")));
    // Both `action: "a.b"` with its variants on one line, and helpers that take the action as an argument.
    const written = files.flatMap((text) => text.split("\n").filter((line) => /\baction:|[aA]udit\w*\(/.test(line)).flatMap((line) => [...line.matchAll(/"((?:order|capacity|availability|sold_out|product|package|media|season|harvest_season|customer|review|theme|shop|payment_method|settings|user|notification|automation|auth|data|waiting_list|conversation|contact|message)\.[a-z_]+(?:\.[a-z_]+)?)"/g)].map(([, name]) => name)));
    expect(written).toEqual(expect.arrayContaining(["order.created", "season.cloned", "settings.order_source.created", "customer.profile_updated", "user.suspended", "data.cleaned_up"]));
    const permissions = readFileSync("src/lib/permissions.ts", "utf8");
    expect([...new Set(written)].filter((name) => !AUDIT_ACTION_TITLES[name] && !permissions.includes(`"${name}"`))).toEqual([]);
    for (const status of ["pending", "pending_confirmation", "approved", "rejected", "hidden", "archived"]) expect(AUDIT_ACTION_TITLES).toHaveProperty([`review.${status}`]);
    for (const type of ["customer_unavailable", "address_issue", "delivery_delayed", "delivery_failed", "rescheduled"]) expect(AUDIT_ACTION_TITLES).toHaveProperty([`order.delivery_exception.${type}`]);
  });

  it("does not call a payment method a payment (#811)", () => {
    expect(["payment_method.enabled", "payment_method.disabled", "payment_method.deleted", "order.payment_recorded", "order.refund_recorded"].map((action) => auditActionTitle(action))).toEqual([
      "Turned on a payment method",
      "Turned off a payment method",
      "Deleted a payment method",
      "Took a payment",
      "Refunded",
    ]);
  });

  it("names the step of an order, and shows the code of an action it does not know", () => {
    expect(auditActionTitle("order.status_changed", { from: "READY", to: "PICKED_UP" })).toBe("Handed over");
    expect(auditActionTitle("order.status_changed", { to: "constructor" })).toBe("Moved the order");
    expect(auditActionTitle("order.status_changed")).toBe("Moved the order");
    expect(auditActionTitle("price.payment_role")).toBe("price.payment_role");
    expect(auditActionTitle("constructor")).toBe("constructor");
  });

  it("does not say published when a review was only featured or its text changed (#963)", () => {
    const title = (changedFields: string[], featured: boolean) => auditActionTitle("review.approved", { changedFields, featured });
    expect(title(["featured"], true)).toBe("Featured the review");
    expect(title(["featured"], false)).toBe("Stopped featuring the review");
    expect(title(["displayText"], true)).toBe("Edited the review");
    expect(title(["status", "featured"], true)).toBe("Published the review");
    expect(auditActionTitle("review.approved")).toBe("Published the review");
  });

  it("has only known actions in the views", () => {
    expect(Object.values(AUDIT_VIEW_ACTIONS).flat().filter((action) => !AUDIT_ACTION_TITLES[action])).toEqual([]);
  });
});

describe("before and after", () => {
  it.each([
    [{ fromMl: 180_000, toMl: 200_000, deltaMl: 20_000 }, [{ field: "ml", oldVal: 180_000, newVal: 200_000 }]],
    [{ fromCents: null, toCents: 500, finalTotalCents: 4500 }, [{ field: "cents", oldVal: null, newVal: 500 }]],
    [{ fromItemSubtotalCents: 4000, toItemSubtotalCents: 3500, fromDeliveryFeeCents: 0, toDeliveryFeeCents: 0, reason: "Own crate" }, [{ field: "itemSubtotalCents", oldVal: 4000, newVal: 3500 }]],
    [{ from: "NEW", to: "CONFIRMED" }, [{ field: "value", oldVal: "NEW", newVal: "CONFIRMED" }]],
    [{ priceBefore: 1, priceAfter: 2, nameOld: "a", nameNew: "b" }, [{ field: "price", oldVal: 1, newVal: 2 }, { field: "name", oldVal: "a", newVal: "b" }]],
    [{ from: "UPCOMING", to: "ACTIVE", before: { status: "UPCOMING" }, after: { status: "ACTIVE" } }, [{ field: "status", oldVal: "UPCOMING", newVal: "ACTIVE" }]],
    // How older product and package edits were stored.
    [{ from: { nameEn: "Blueberry", active: true }, to: { nameEn: "Bilberry", active: true } }, [{ field: "nameEn", oldVal: "Blueberry", newVal: "Bilberry" }]],
    [{ changedFields: { priceCents: [4000, 3500], volumeMl: [5000, 5000] } }, [{ field: "priceCents", oldVal: 4000, newVal: 3500 }]],
    [{ from: "NEW" }, undefined],
  ])("reads %j", (details, changes) => {
    expect(parseAuditDiff(JSON.stringify(details)).changes).toEqual(changes);
  });

  it("names changed fields whose values were not kept", () => {
    expect(parseAuditDiff(JSON.stringify({ changedFields: ["name", "notes"] })).changedFields).toEqual(["name", "notes"]);
  });
});

describe("entries", () => {
  const directory = mkdtempSync(join(tmpdir(), "metsanilo-audit-words-"));
  let database: Database;
  let close = () => {};
  const entry = (id: string, action: string, entityType: string, entityId: string, details: unknown = {}) => ({ id, shopId: "shop-main", actor: "system", action, entityType, entityId, detailsJson: JSON.stringify(details), createdAt: NOW });
  const targets = async () => Object.fromEntries((await listAuditEntries(database, EVERYTHING, { limit: 100 })).items.map(({ id, targetInfo }) => [id, targetInfo]));

  beforeAll(async () => {
    const url = `file:${join(directory, "test.db")}`;
    process.env.TURSO_DATABASE_URL = url;
    process.env.SHOP_ID = "shop-main";
    resetEnvForTests();
    const connection = createDatabaseConnection(url);
    database = connection.database;
    close = connection.close;
    await migrate(database, { migrationsFolder: "./drizzle" });
    await database.insert(shops).values({ id: "shop-main", slug: "main", nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
    await database.insert(products).values({ id: "blue", shopId: "shop-main", code: "BLUE", slug: "blue", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2026-12-01", availableThrough: "2027-01-31" });
    await database.insert(packages).values({ id: "pack", shopId: "shop-main", productId: "blue", labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5000, priceCents: 4000 });
    await database.insert(availability).values({ id: "day", shopId: "shop-main", productId: "blue", businessDate: "2026-12-28", capacityMl: 200_000, updatedAt: NOW });
    await database.insert(customers).values({ id: "aino", shopId: "shop-main", name: "Aino Example", createdAt: NOW, updatedAt: NOW });
    await database.insert(orders).values({ id: "order-1", shopId: "shop-main", publicReference: "R-04C09BC14", idempotencyKey: "key-1", productId: "blue", packageId: "pack", productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "5 litraa", packageLabelEn: "5 litres", quantity: 1, volumeMl: 5000, itemSubtotalCents: 4000, finalTotalCents: 4000, fulfillmentDate: "2026-12-28", fulfillmentMethod: "PICKUP", customerName: "Aino Example", mobile: "0400000000", locale: "fi", status: "CONFIRMED", createdAt: NOW, updatedAt: NOW });
    await database.insert(auditEntries).values([
      entry("paid", "order.payment_recorded", "order", "order-1", { amountCents: 4800, method: "MOBILEPAY" }),
      entry("capacity", "capacity.updated", "availability", "day", { fromMl: 180_000, toMl: 200_000 }),
      entry("package", "package.updated", "package", "pack"),
      entry("gone", "order.permanently_deleted", "order", "order-gone", { publicReference: "R-D7EF5FC18" }),
      entry("gone-product", "product.deleted", "product", "red", { nameEn: "Lingonberry" }),
      entry("method", "payment_method.disabled", "shop_payment_method", "MOBILEPAY", { method: "MOBILEPAY", enabled: false, before: { enabled: true }, after: { enabled: false } }),
      entry("method-kept", "payment_method.deleted", "shop_payment_method", "method-1", { method: "BANK_TRANSFER" }),
      entry("method-unknown", "payment_method.deleted", "shop_payment_method", "method-2"),
      entry("person", "customer.updated", "customer", "aino", { changedFields: ["name"] }),
      entry("cleanup", "data.cleaned_up", "data_cleanup", "cleanup-1", { startedBy: "DASHBOARD", requestCounts: 37 }),
      entry("role", "user.role_updated", "user", "nobody-here", { fromRole: "STAFF", toRole: "MANAGER" }),
    ]);
  });
  afterAll(() => { close(); rmSync(directory, { recursive: true, force: true }); });

  it("names the record and links to it only while it exists", async () => {
    expect(await targets()).toEqual({
      capacity: { label: "Blueberry, 28 Dec", href: "/admin/availability?startDate=2026-12-28&productId=blue" },
      package: { label: "Blueberry, 5 litres", href: "/admin/products/blue" },
      paid: { label: "R-04C09BC14", href: "/admin/orders/order-1" },
      gone: { label: "R-D7EF5FC18" },
      "gone-product": { label: "Lingonberry" },
      method: { label: "MobilePay" },
      "method-kept": { label: "Bank transfer" },
      "method-unknown": { label: "Payment method" },
      cleanup: { label: "Storage times", href: "/admin/settings?section=data" },
      person: { label: "Aino Example", href: "/admin/customers/aino" },
      role: { label: "User nobody-h" },
    });
  });

  it.each([["money", ["paid", "package", "method", "method-kept", "method-unknown"]], ["permissions", ["role"]], ["personal", ["person", "gone", "cleanup"]], ["all", ["role", "cleanup", "person", "package", "method", "method-kept", "method-unknown", "gone-product", "gone", "capacity", "paid"]]] as const)("shows and exports the view %s", async (view, ids) => {
    const { items, total } = await listAuditEntries(database, EVERYTHING, { view, limit: 100 });
    expect(items.map(({ id }) => id).toSorted()).toEqual([...ids].toSorted());
    expect(total).toBe(ids.length);
    const exported: string[] = [];
    for await (const batch of exportAuditEntries(database, EVERYTHING, { view })) exported.push(...batch.map(({ id }) => id));
    expect(exported.toSorted()).toEqual([...ids].toSorted());
  });

  it("finds an entry by its own ID, which is the support ID", async () => {
    expect((await listAuditEntries(database, EVERYTHING, { search: "gone-product" })).items.map(({ id }) => id)).toEqual(["gone-product"]);
  });

  it("finds an order by its number, although its entries keep only the ID", async () => {
    expect((await listAuditEntries(database, EVERYTHING, { search: "r-04c09" })).items.map(({ id }) => id)).toEqual(["paid"]);
  });

  it("names every entry of a deleted order by its number, with no link, and not by another shop's entry", async () => {
    await database.insert(shops).values({ id: "shop-other", slug: "other", nameFi: "Toinen", nameEn: "Other", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 2", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
    const added = [
      entry("gone-moved", "order.status_changed", "order", "order-gone", { from: "NEW", to: "CANCELLED" }),
      entry("lost-moved", "order.status_changed", "order", "order-lost", { from: "NEW", to: "CANCELLED" }),
      { ...entry("lost-elsewhere", "order.created", "order", "order-lost", { reference: "R-OTHER" }), shopId: "shop-other" },
    ];
    await database.insert(auditEntries).values(added);
    for (const access of [EVERYTHING, { customers: false, orders: false, pickers: false, waitingList: false, inbox: false, purchases: true }]) {
      const { items } = await listAuditEntries(database, access, { limit: 100 });
      const target = (id: string) => items.find((item) => item.id === id)?.targetInfo;
      expect(target("gone-moved")).toEqual({ label: "R-D7EF5FC18" });
      expect(target("lost-moved")).toEqual({ label: "Order order-lo" });
    }
    await database.delete(auditEntries).where(inArray(auditEntries.id, added.map(({ id }) => id)));
  });

  it("finds a customer by name only for a reader of customers", async () => {
    expect((await listAuditEntries(database, EVERYTHING, { search: "aino ex" })).items.map(({ id }) => id)).toEqual(["person"]);
    expect((await listAuditEntries(database, { customers: false, orders: true, pickers: true, waitingList: true, inbox: true, purchases: true }, { search: "aino ex" })).total).toBe(0);
  });
});
