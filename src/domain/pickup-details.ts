import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { fulfillmentLocations, type orders, type shops } from "@/db/schema";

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

type ShopPickup = Pick<typeof shops.$inferSelect, "pickupNameFi" | "pickupNameEn" | "pickupAddress" | "pickupInstructionsFi" | "pickupInstructionsEn" | "pickupTime">;

/**
 * What a customer needs to collect an order: the default pickup location, or the shop's own pickup fields when there
 * is none (#728). The two are never mixed, except that only the shop has a pickup time.
 */
export function pickupDetails(shop: ShopPickup, location: typeof fulfillmentLocations.$inferSelect | undefined, locale: "fi" | "en") {
  const fi = locale === "fi";
  const place = location
    ? { name: fi ? location.nameFi : location.nameEn, address: location.address, instructions: fi ? location.instructionsFi : location.instructionsEn }
    : { name: fi ? shop.pickupNameFi : shop.pickupNameEn, address: shop.pickupAddress, instructions: fi ? shop.pickupInstructionsFi : shop.pickupInstructionsEn };
  return { ...place, time: shop.pickupTime };
}

/** The order's own pickup place in the other language. Its saved location holds both; without one, only the shop's own unchanged place can be translated. */
export function pickupPlaceIn(locale: "fi" | "en", order: Pick<typeof orders.$inferSelect, "pickupLocationSnapshotJson" | "pickupAddress">, shop: ShopPickup) {
  const saved = order.pickupLocationSnapshotJson ? JSON.parse(order.pickupLocationSnapshotJson) as Parameters<typeof pickupDetails>[1] : undefined;
  if (!saved && shop.pickupAddress !== order.pickupAddress) return {};
  const { name, instructions } = pickupDetails(shop, saved, locale);
  return { pickupName: name, pickupInstructions: instructions };
}
