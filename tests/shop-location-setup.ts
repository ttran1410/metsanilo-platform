import { setShopLocation } from "@/app/admin/shared/shop-location";
import type { ShopLocation } from "@/domain/shop-location";

/** The shop of the tests. */
export const PORI: ShopLocation = { country: "FI", usualCity: "Pori", timezone: "Europe/Helsinki" };

// Screens are tested without the page frame, which sets this from the database.
setShopLocation(PORI);
