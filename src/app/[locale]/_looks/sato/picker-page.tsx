import { pickerPagePath } from "../../_shop/picker-words";
import type { Look } from "../look";
import { Page as SatoPage } from "./frame";

/** The frame of "Become a picker" (#1186). The page and its form are shared; Sato gives its header, footer and classes. */
const Page: Look["picker"]["Page"] = ({ shop, today, locale, theme, children }) =>
  <SatoPage {...{ shop, today, locale, theme }} otherLanguage={pickerPagePath(locale === "fi" ? "en" : "fi")}><main className="sato-width sato-plain">{children}</main></SatoPage>;

/** The picker's own page (#1190) in the same frame. Its language link keeps the private link. */
const OwnPage: Look["picker"]["OwnPage"] = ({ shop, today, locale, theme, otherLanguage, children }) =>
  <SatoPage {...{ shop, today, locale, theme }} otherLanguage={otherLanguage}><main className="sato-width sato-plain sato-picker-own">{children}</main></SatoPage>;

export const picker: Look["picker"] = {
  Page,
  OwnPage,
  parts: {
    main: "sato-picker", label: "sato-picker-step", lead: "sato-lead", button: "sato-button", quietButton: "sato-button sato-quiet",
    steps: "sato-picker-steps", levels: "sato-picker-levels", level: "sato-card", strong: "sato-picker-strong",
    field: "sato-field", fieldWrong: "sato-field-wrong", error: "sato-error", choices: "sato-picker-choices", choice: "sato-picker-choice", phoneBox: "sato-phone-box",
    note: "sato-note", noteBad: "sato-note-bad", link: "sato-link", fine: "sato-picker-fine", contact: "sato-contact", actions: "sato-picker-actions",
    trips: "sato-picker-trips", trip: "sato-card sato-picker-trip", facts: "sato-picker-facts", price: "sato-picker-price", box: "sato-picker-box", bought: "sato-picker-bought",
  },
};
