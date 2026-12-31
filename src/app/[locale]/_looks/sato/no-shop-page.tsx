import type { Look } from "../look";
import { Page } from "./frame";

export const NoShopPage: Look["NoShopPage"] = ({ locale, theme }) => <Page locale={locale} theme={theme}><main className="sato-width sato-plain"><p>{locale === "fi" ? "Kauppaa ei ole määritetty." : "Shop is not configured."}</p></main></Page>;
