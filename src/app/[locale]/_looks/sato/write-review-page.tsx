import type { Look } from "../look";
import { Page } from "./frame";
import { WriteReview } from "./write-review";

export const WriteReviewPage: Look["WriteReviewPage"] = ({ locale, theme, shop, today, country }) => <Page {...{ shop, today, locale, theme }}><WriteReview locale={locale} country={country} /></Page>;
