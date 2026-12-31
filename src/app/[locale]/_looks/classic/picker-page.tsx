import Link from "next/link";
import type { Locale } from "@/lib/format";
import type { ShopInfo } from "../../_shop/load";
import { pickerPagePath, pickerWords } from "../../_shop/picker-words";
import type { Look } from "../look";
import { InfoPage } from "./info-page";

/** The frame of "Become a picker" (#1186) in the shop before the redesign: the menu and footer of its other pages. */
const Page: Look["picker"]["Page"] = ({ locale, shop, theme, children }) => <InfoPage locale={locale} shop={shop} theme={theme} paymentMethods={[]} kind="become-a-picker">{children}</InfoPage>;

/** The picker's own page (#1190) in the same frame. Its language link keeps the private link. */
const OwnPage: Look["picker"]["OwnPage"] = ({ locale, shop, theme, otherLanguage, children }) => <InfoPage locale={locale} shop={shop} theme={theme} paymentMethods={[]} kind="become-a-picker" otherLanguage={otherLanguage}>{children}</InfoPage>;

export const picker: Look["picker"] = {
  Page,
  OwnPage,
  parts: {
    main: "classic-picker", label: "classic-picker-step", lead: "classic-picker-lead", button: "btn btn-accent classic-picker-button", quietButton: "btn btn-secondary classic-picker-button",
    steps: "classic-picker-steps", levels: "classic-picker-levels", level: "classic-picker-level", strong: "classic-picker-strong",
    field: "classic-picker-field", fieldWrong: "classic-picker-wrong", error: "classic-picker-error", choices: "classic-picker-choices", choice: "classic-picker-choice", phoneBox: "classic-picker-phone",
    note: "classic-picker-note", noteBad: "classic-picker-note-bad", link: "classic-picker-link", fine: "classic-picker-fine", contact: "classic-picker-contact", actions: "classic-picker-actions",
    trips: "classic-picker-trips", trip: "classic-picker-trip", facts: "classic-picker-facts", price: "classic-picker-price", box: "classic-picker-box", bought: "classic-picker-bought",
  },
};

/** At the bottom of every page, next to About us, and never in the menu at the top (#1186). */
export function PickerLink({ shop, locale }: { shop?: Pick<ShopInfo, "pickersVisible">; locale: Locale }) {
  return shop?.pickersVisible ? <Link href={pickerPagePath(locale)}>{pickerWords[locale].link}</Link> : null;
}
