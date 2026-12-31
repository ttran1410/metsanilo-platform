import type { Look } from "../look";
import { HomePage } from "./home-page";
import { NotFoundPage } from "./not-found-page";
import { ReservePage } from "./reserve-page";

/** Today's design with larger text and the reservation in steps (#1141). The other pages come with #1143. */
export const sato: Pick<Look, "HomePage" | "ReservePage" | "NotFoundPage"> = { HomePage, ReservePage, NotFoundPage };
