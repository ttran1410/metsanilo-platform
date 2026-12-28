import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { fulfillmentLocations, type shops } from "@/db/schema";

/** The shop's active default location of `type`, as set in Settings. */
export function findDefaultLocation(database: { query: Database["query"] }, shopId: string, type: "PICKUP" | "DELIVERY_ORIGIN") {
  return database.query.fulfillmentLocations.findFirst({
    where: and(
      eq(fulfillmentLocations.shopId, shopId),
      eq(fulfillmentLocations.type, type),
      eq(fulfillmentLocations.active, true),
      eq(fulfillmentLocations.isDefault, true),
    ),
  });
}

/**
 * What a customer needs to collect an order: the default pickup location, or the shop's own pickup fields when there
 * is none (#728). The two are never mixed, except that only the shop has a pickup time.
 */
export function pickupDetails(shop: typeof shops.$inferSelect, location: typeof fulfillmentLocations.$inferSelect | undefined, locale: "fi" | "en") {
  const fi = locale === "fi";
  const place = location
    ? { name: fi ? location.nameFi : location.nameEn, address: location.address, instructions: fi ? location.instructionsFi : location.instructionsEn }
    : { name: fi ? shop.pickupNameFi : shop.pickupNameEn, address: shop.pickupAddress, instructions: fi ? shop.pickupInstructionsFi : shop.pickupInstructionsEn };
  return { ...place, time: shop.pickupTime };
}
