import type { Look } from "../look";
import { HomePage } from "./home-page";
import { InfoPage } from "./info-page";
import { legal } from "./legal-page";
import { NoShopPage } from "./no-shop-page";
import { NotFoundPage } from "./not-found-page";
import { order } from "./order-page";
import { picker } from "./picker-page";
import { ReservePage } from "./reserve-page";
import { ReviewsPage } from "./reviews-page";

/** The shop as it was before the new looks (#1137), kept as the way back. */
export const classic: Look = { HomePage, ReservePage, ReviewsPage, InfoPage, legal, picker, order, NotFoundPage, NoShopPage };
