import { createClient } from "@libsql/client";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { availability, harvestSeasons, packages, products, seasons, shops } from "../src/db/schema";
import * as schema from "../src/db/schema";
import { validateRuntimeEnvironment } from "../src/lib/env";
import { hashPassword } from "../src/domain/passwords";
import { pickProductColor } from "../src/domain/products";
import { assertNoOrphanedForcedChangeUsers, reconcileBootstrapAdmin } from "../src/lib/auth-integration";

const preflight = validateRuntimeEnvironment({ production: process.env.NODE_ENV === "production" || process.env.RELEASE_PREFLIGHT === "true" });
if (!preflight.ok) throw new Error(`Environment preflight failed: ${preflight.errors.join("; ")}`);

function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required seed variable: ${name}`);
  return value;
}

function positiveInteger(name: string) {
  const value = Number(required(name));
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
  return value;
}

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const availableFrom = required("SEED_AVAILABLE_FROM");
const availableThrough = required("SEED_AVAILABLE_THROUGH");
if (!datePattern.test(availableFrom) || !datePattern.test(availableThrough) || availableFrom > availableThrough) {
  throw new Error("Seed availability dates must be YYYY-MM-DD with start on or before end");
}

const shopId = process.env.SHOP_ID?.trim() || "shop-main";
const shopSlug = process.env.SHOP_SLUG?.trim() || "metsanilo";
const productCode = required("SEED_PRODUCT_CODE");
const safeCode = productCode.toLowerCase().replace(/[^a-z0-9-]/g, "-");
const productId = `product-${safeCode}`;
const packageId = `package-${safeCode}`;
const now = new Date().toISOString();
const nowDate = new Date(now);
const client = createClient({
  url: preflight.config.TURSO_DATABASE_URL,
  authToken: preflight.config.TURSO_AUTH_TOKEN,
});
const database = drizzle(client, { schema });

const existingShops = await database.select({ id: shops.id }).from(shops);
if (existingShops.some((shop) => shop.id !== shopId)) {
  throw new Error(`Seed refused: database contains another shop. Expected only ${shopId}.`);
}
if (existingShops.some((shop) => shop.id === shopId) && process.env.SEED_ALLOW_EXISTING !== "true") {
  throw new Error("Seed refused: existing shop detected. Set SEED_ALLOW_EXISTING=true after reviewing the configured values.");
}

await assertNoOrphanedForcedChangeUsers(database);

if (process.env.SEED_DRY_RUN === "true") {
  console.log(`Seed preflight passed for ${shopId}; no changes written.`);
  client.close();
  process.exit(0);
}

const bootstrapEmail = required("BOOTSTRAP_ADMIN_EMAIL").toLowerCase();
const bootstrapPassword = required("BOOTSTRAP_ADMIN_PASSWORD");
await database
  .insert(shops)
  .values({
    id: shopId,
    slug: shopSlug,
    nameFi: required("SHOP_NAME_FI"),
    nameEn: required("SHOP_NAME_EN"),
    timezone: process.env.SHOP_TIMEZONE?.trim() || "Europe/Helsinki",
    active: true,
    pickupNameFi: required("PICKUP_NAME_FI"),
    pickupNameEn: required("PICKUP_NAME_EN"),
    pickupAddress: required("PICKUP_ADDRESS"),
    pickupInstructionsFi: required("PICKUP_INSTRUCTIONS_FI"),
    pickupInstructionsEn: required("PICKUP_INSTRUCTIONS_EN"),
    pickupTime: process.env.PICKUP_TIME?.trim() || "20:00",
    contactPhone: process.env.CONTACT_PHONE?.trim() || "",
    contactEmail: process.env.CONTACT_EMAIL?.trim() || "",
    contactHours: process.env.CONTACT_HOURS?.trim() || "",
  })
  .onConflictDoUpdate({
    target: shops.id,
    set: {
      slug: shopSlug,
      nameFi: required("SHOP_NAME_FI"),
      nameEn: required("SHOP_NAME_EN"),
      timezone: process.env.SHOP_TIMEZONE?.trim() || "Europe/Helsinki",
      pickupNameFi: required("PICKUP_NAME_FI"),
      pickupNameEn: required("PICKUP_NAME_EN"),
      pickupAddress: required("PICKUP_ADDRESS"),
      pickupInstructionsFi: required("PICKUP_INSTRUCTIONS_FI"),
      pickupInstructionsEn: required("PICKUP_INSTRUCTIONS_EN"),
      pickupTime: process.env.PICKUP_TIME?.trim() || "20:00",
      contactPhone: process.env.CONTACT_PHONE?.trim() || "",
      contactEmail: process.env.CONTACT_EMAIL?.trim() || "",
      contactHours: process.env.CONTACT_HOURS?.trim() || "",
    },
  });

const bootstrapUserId = `user-${shopId}-admin`;
const bootstrapDisplayName = process.env.ADMIN_DISPLAY_NAME?.trim() || "Shop admin";
const bootstrapHash = hashPassword(bootstrapPassword);
await reconcileBootstrapAdmin(database, { id: bootstrapUserId, shopId, email: bootstrapEmail, hashedPassword: bootstrapHash, displayName: bootstrapDisplayName, now: nowDate });

await database
  .insert(products)
  .values({
    id: productId,
    shopId,
    code: productCode,
    slug: safeCode,
    nameFi: required("SEED_PRODUCT_NAME_FI"),
    nameEn: required("SEED_PRODUCT_NAME_EN"),
    availableFrom,
    availableThrough,
    active: true,
    color: pickProductColor({ nameFi: required("SEED_PRODUCT_NAME_FI"), nameEn: required("SEED_PRODUCT_NAME_EN") }, []),
  })
  .onConflictDoUpdate({
    target: products.id,
    set: {
      nameFi: required("SEED_PRODUCT_NAME_FI"),
      nameEn: required("SEED_PRODUCT_NAME_EN"),
      availableFrom,
      availableThrough,
      active: true,
    },
  });

await database
  .insert(packages)
  .values({
    id: packageId,
    shopId,
    productId,
    labelFi: required("SEED_PACKAGE_LABEL_FI"),
    labelEn: required("SEED_PACKAGE_LABEL_EN"),
    volumeMl: positiveInteger("SEED_PACKAGE_ML"),
    priceCents: positiveInteger("SEED_PACKAGE_PRICE_CENTS"),
    active: true,
  })
  .onConflictDoUpdate({
    target: packages.id,
    set: {
      labelFi: required("SEED_PACKAGE_LABEL_FI"),
      labelEn: required("SEED_PACKAGE_LABEL_EN"),
      volumeMl: positiveInteger("SEED_PACKAGE_ML"),
      priceCents: positiveInteger("SEED_PACKAGE_PRICE_CENTS"),
      active: true,
    },
  });

function seedDays(seasonId: string | null) {
  const days: (typeof availability.$inferInsert)[] = [];
  for (const cursor = new Date(`${availableFrom}T00:00:00Z`); cursor <= new Date(`${availableThrough}T00:00:00Z`); cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const businessDate = cursor.toISOString().slice(0, 10);
    days.push({ id: `${shopId}:${productId}:${businessDate}`, shopId, productId, seasonId, businessDate, capacityMl: positiveInteger("SEED_DAILY_CAPACITY_ML"), reservedMl: 0, acceptsOrders: true, manualSoldOut: false, version: 1, updatedAt: now });
  }
  return days;
}

// A new product sells through a season and its harvest, which SHARED_SEASONS_ENFORCED requires (#489). A product that
// already has days or harvests keeps its own model: adding a harvest over existing days would stop their sales. Once it
// has harvests, staff plan its days on the Availability page.
const harvestId = `harvest-${safeCode}`;
const inShop = <T extends typeof availability | typeof harvestSeasons>(table: T) => and(eq(table.shopId, shopId), eq(table.productId, productId));
const [existingDay] = await database.select({ id: availability.id }).from(availability).where(inShop(availability)).limit(1);
const [existingHarvest] = await database.select({ id: harvestSeasons.id }).from(harvestSeasons).where(inShop(harvestSeasons)).limit(1);
const newProduct = !existingDay && !existingHarvest;
if (newProduct) {
  const year = availableFrom.slice(0, 4);
  const season = { shopId, nameFi: `Satokausi ${year}`, nameEn: `Season ${year}`, startDate: availableFrom, endDate: availableThrough, status: "ACTIVE" as const, createdAt: now, updatedAt: now };
  const sharedSeasonId = `season-${safeCode}`;
  // One batch with the days: a harvest without its days would look like a planned product to the next run.
  await database.batch([
    database.insert(seasons).values({ id: sharedSeasonId, ...season }).onConflictDoNothing(),
    database.insert(harvestSeasons).values({ id: harvestId, productId, sharedSeasonId, ...season }),
    database.insert(availability).values(seedDays(harvestId)),
  ]);
} else if (!existingHarvest) {
  await database.insert(availability).values(seedDays(null)).onConflictDoNothing();
}

client.close();
console.log(existingHarvest
  ? "Seeded configured shop, product, and package. The product has harvests, so its days were not changed."
  : `Seeded configured shop, product, package, and ${availableFrom}…${availableThrough} availability.`);
