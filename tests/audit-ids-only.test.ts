import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDatabaseConnection, type Database } from "@/db/client";
import { auditEntries, notifications, orders, packages, products, reviews, shops } from "@/db/schema";
import { markAdminFilteredNotificationsRead } from "@/domain/admin-notification-actions";
import { deleteAdminOrder } from "@/domain/admin-order-actions";
import { deleteAdminReview, replyAdminToReview, updateAdminReview } from "@/domain/admin-review-actions";
import { createUser, updateAdminProfile, updateUserProfileAndRole } from "@/domain/admin-user-actions";
import { listAuditEntries } from "@/domain/audit";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// #742, #914: entries are never deleted, so they name people by ID only, and the log still says who did what.
const SHOP = "shop-main";
const NOW = "2026-12-28T10:00:00.000Z";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-audit-ids-"));
let database: Database;
let close = () => {};
// A route passes the signed-in person with everything it knows about them.
const maija = { id: "maija", role: "ADMIN" as const, shopId: SHOP, email: "maija.makinen@example.test", displayName: "Maija Mäkinen", active: true };
const context = { actor: maija, shop: { id: SHOP } };

beforeAll(async () => {
  const url = `file:${join(directory, "test.db")}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  close = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: "main", nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
  await provisionAuthenticatedTestUser(database, { id: maija.id, shopId: SHOP, role: maija.role, email: maija.email, password: "Disposable-test-password-742!" });
  await database.insert(products).values({ id: "blue", shopId: SHOP, code: "BLUE", slug: "blue", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2026-12-01", availableThrough: "2027-01-31" });
  await database.insert(packages).values({ id: "pack", shopId: SHOP, productId: "blue", labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5000, priceCents: 4000 });
  await database.insert(orders).values({ id: "order-1", shopId: SHOP, publicReference: "R-04C09BC14", idempotencyKey: "key-1", productId: "blue", packageId: "pack", productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "5 litraa", packageLabelEn: "5 litres", quantity: 1, volumeMl: 5000, itemSubtotalCents: 4000, finalTotalCents: 4000, fulfillmentDate: "2026-12-28", fulfillmentMethod: "PICKUP", customerName: "Aino Virtanen", mobile: "0400000000", locale: "fi", status: "CANCELLED", createdAt: NOW, updatedAt: NOW });
  await database.insert(reviews).values({ id: "review-1", shopId: SHOP, displayName: "Aino Virtanen", reviewerName: "Aino Virtanen", rating: 5, originalText: "Hyviä marjoja, terveisin Aino", status: "APPROVED", createdAt: NOW, updatedAt: NOW });
  await database.insert(notifications).values({ id: "note-1", shopId: SHOP, eventKey: "note-1", category: "NEW_ORDER", title: "New order", body: "From Aino Virtanen", createdAt: NOW });
});
afterAll(() => { close(); rmSync(directory, { recursive: true, force: true }); });

it("stores no name, email or review text, and still says who did what to which record", async () => {
  await markAdminFilteredNotificationsRead(database, context, { state: "UNREAD", query: "Virtanen" }, { canReadOrders: true });
  await deleteAdminOrder(database, context, { orderId: "order-1", publicReference: "R-04C09BC14", reason: "Test order" });
  const version = async () => ({ expectedUpdatedAt: (await database.query.reviews.findFirst({ where: eq(reviews.id, "review-1") }))!.updatedAt });
  await updateAdminReview(database, context, { ...await version(), id: "review-1", displayName: "Aino V.", displayText: "Hyviä marjoja, toivoo Aino", rating: 4 });
  await replyAdminToReview(database, context, { ...await version(), id: "review-1", replyText: "Kiitos Aino!" });
  await deleteAdminReview(database, context, { ...await version(), id: "review-1" });
  const { user } = await createUser(database, context, { email: "pekka.laine@example.test", displayName: "Pekka Laine", role: "STAFF" });
  await updateUserProfileAndRole(database, context, { userId: user.id, displayName: "Pekka Laine-Koski" });
  await updateAdminProfile(database, context, "Maija Mäkinen-Salo");

  const stored = await database.select().from(auditEntries).where(eq(auditEntries.shopId, SHOP));
  expect(stored.map(({ action }) => action).toSorted()).toEqual([
    "notification.filtered_set_marked_read", "order.permanently_deleted", "review.deleted", "review.seller_replied", "review.updated", "user.created", "user.profile_updated", "user.profile_updated",
  ]);
  expect(new Set(stored.map(({ actor }) => actor))).toEqual(new Set(["maija"]));
  expect(JSON.stringify(stored)).not.toMatch(/Aino|Virtanen|Pekka|Laine|Mäkinen|@|marjoja|Kiitos/);
  const details = (action: string) => JSON.parse(stored.find((entry) => entry.action === action)!.detailsJson);
  expect(details("review.updated")).toMatchObject({ rating: 4, changedFields: ["displayText", "rating", "displayName"] });

  const log = async (search?: string) => (await listAuditEntries(database, { customers: true, orders: true, pickers: true, waitingList: true, inbox: true, purchases: true }, { search, limit: 100 })).items;
  const shown = await log();
  expect(new Set(shown.map(({ actorInfo }) => actorInfo.name))).toEqual(new Set(["Maija Mäkinen-Salo"]));
  const labelOf = (action: string) => shown.find((entry) => entry.action === action)!.targetInfo.label;
  expect(labelOf("order.permanently_deleted")).toBe("R-04C09BC14");
  expect(labelOf("user.created")).toBe("Pekka Laine-Koski");
  // The email is not in the entries, but it still finds the person.
  expect(await log("maija.makinen@")).toHaveLength(shown.length);
  expect((await log("pekka.laine@")).map(({ action }) => action).toSorted()).toEqual(["user.created", "user.profile_updated"]);
});
