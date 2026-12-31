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
import { WriteReviewPage } from "./write-review-page";

/** Today's design with larger text and the reservation in steps (#1141). */
export const sato: Look = { HomePage, ReservePage, ReviewsPage, WriteReviewPage, InfoPage, legal, picker, order, NotFoundPage, NoShopPage };
