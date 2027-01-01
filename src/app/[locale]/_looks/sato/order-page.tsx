import type { Look } from "../look";
import { Page as SatoPage } from "./frame";
import { reviewFormStyles } from "./review-form-styles";

/** The frame of the page of one order (#1218). The page and its form are shared; Sato gives its header, footer and classes. */
const Page: Look["order"]["Page"] = ({ children, ...frame }) => <SatoPage {...frame}><main className="sato-width sato-plain">{children}</main></SatoPage>;

export const order: Look["order"] = {
  Page,
  parts: { main: "sato-order", lead: "sato-lead", steps: "sato-order-steps", facts: "sato-receipt", number: "sato-order-number", contact: "sato-contact", contactButtons: "sato-contact-buttons", button: "sato-button sato-quiet", mainButton: "sato-button sato-order-again", note: "sato-note sato-order-asked", ask: "sato-note sato-order-ask", yes: "sato-button", refusal: "sato-order-not-sent", form: reviewFormStyles },
};
