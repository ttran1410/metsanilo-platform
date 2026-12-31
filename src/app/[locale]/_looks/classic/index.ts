import type { Look } from "../look";
import { HomePage } from "./home-page";
import { InfoPage } from "./info-page";
import { LegalPage, LegalSection, legalLink } from "./legal-page";
import { NoShopPage } from "./no-shop-page";
import { NotFoundPage } from "./not-found-page";
import { ReservePage } from "./reserve-page";
import { ReviewsPage } from "./reviews-page";

/** The shop as it was before the new looks (#1137), kept as the way back. */
export const classic: Look = { HomePage, ReservePage, ReviewsPage, InfoPage, legal: { Page: LegalPage, Section: LegalSection, linkClass: legalLink }, NotFoundPage, NoShopPage };
