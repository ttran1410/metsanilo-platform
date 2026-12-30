import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, type Database } from "@/db/client";
import { shops, shopPaymentMethods } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { listPaymentMethods, setPaymentMethod } from "@/domain/payment-methods";
import * as collectionRoute from "@/app/api/admin/payment-methods/route";
import * as memberRoute from "@/app/api/admin/payment-methods/[method]/route";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-payment-method-test-"));
const previousDatabaseUrl = process.env.TURSO_DATABASE_URL;
const previousShopId = process.env.SHOP_ID;
let database: Database;
let closeDatabase: () => void;

function shopValues(id: string, slug: string) {
  return {
    id,
    slug,
    nameFi: "Testikauppa",
    nameEn: "Test Shop",
    timezone: "Europe/Helsinki",
    active: true,
    pickupNameFi: "Nouto",
    pickupNameEn: "Pickup",
    pickupAddress: "Torikatu 1",
    pickupInstructionsFi: "Ohje",
    pickupInstructionsEn: "Instructions",
    pickupTime: "20:00",
  };
}

beforeEach(async () => {
  const databaseUrl = `file:${join(directory, `test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-settings-main";
  resetEnvForTests();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values([
    shopValues("shop-settings-main", "settings-main"),
    shopValues("shop-settings-other", "settings-other"),
  ]);
});

afterEach(() => {
  closeDatabase?.();
  if (previousDatabaseUrl === undefined) delete process.env.TURSO_DATABASE_URL;
  else process.env.TURSO_DATABASE_URL = previousDatabaseUrl;
  if (previousShopId === undefined) delete process.env.SHOP_ID;
  else process.env.SHOP_ID = previousShopId;
  resetEnvForTests();
});

afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe("payment method persistence", () => {
  // Deleting the row of a method that was turned off turned it on again.
  it("cannot be deleted through the API (#793)", () => {
    expect(collectionRoute).not.toHaveProperty("DELETE");
    expect(memberRoute).not.toHaveProperty("DELETE");
  });

  it("round-trips localized instructions and preserves omitted values and the stored merchant details on updates", async () => {
    const merchantDetailsJson = JSON.stringify({ account: "FI123" });
    await database.insert(shopPaymentMethods).values({ id: "bank", shopId: "shop-settings-main", method: "BANK_TRANSFER", enabled: false, merchantDetailsJson, updatedAt: "2026-01-01T00:00:00.000Z" });
    const initial = await setPaymentMethod(database, "BANK_TRANSFER", true, "admin@example.test", {
      instructionsFi: "Maksa viitteellä 123",
      instructionsEn: "Pay using reference 123",
    });

    expect(initial).toMatchObject({
      method: "BANK_TRANSFER",
      instructionsFi: "Maksa viitteellä 123",
      instructionsEn: "Pay using reference 123",
      merchantDetailsJson,
    });

    const updated = await setPaymentMethod(database, "BANK_TRANSFER", true, "admin@example.test", {
      instructionsEn: "Use reference 456",
    });
    const listed = await listPaymentMethods(database);

    expect(updated).toMatchObject({
      instructionsFi: "Maksa viitteellä 123",
      instructionsEn: "Use reference 456",
      merchantDetailsJson,
    });
    expect(listed.find((method) => method.method === "BANK_TRANSFER")).toMatchObject(updated);
  });

  it("scopes payment method reads and writes to the configured shop", async () => {
    const otherShopMethod = {
      id: "other-shop-bank-transfer",
      shopId: "shop-settings-other",
      method: "BANK_TRANSFER" as const,
      enabled: false,
      instructionsFi: "Toisen kaupan ohje",
      instructionsEn: "Other shop instructions",
      merchantDetailsJson: JSON.stringify({ account: "FI999" }),
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    await database.insert(shopPaymentMethods).values(otherShopMethod);

    await setPaymentMethod(database, "BANK_TRANSFER", true, "admin@example.test", {
      instructionsFi: "Main shop instructions",
      instructionsEn: "Main shop instructions",
    });

    const listed = await listPaymentMethods(database);
    const storedRows = await database.select().from(shopPaymentMethods);

    expect(listed.find((method) => method.method === "BANK_TRANSFER")).toMatchObject({
      shopId: "shop-settings-main",
      instructionsFi: "Main shop instructions",
    });
    expect(storedRows.find((method) => method.shopId === "shop-settings-other")).toEqual(otherShopMethod);
  });
});