import type { Look } from "../look";
import { InfoPage } from "./info-page";

/** The frame of the page of one order (#1218) in the shop before the redesign, so links that were sent work here too. The form is the new one, not the popup of its Reviews page. */
const Page: Look["order"]["Page"] = (frame) => <InfoPage {...frame} paymentMethods={[]} kind="order" />;

export const order: Look["order"] = {
  Page,
  parts: {
    main: "classic-order", lead: "classic-order-lead", steps: "classic-order-steps", facts: "classic-order-facts", number: "classic-order-number", contact: "classic-order-contact", contactButtons: "classic-order-buttons", button: "btn btn-secondary classic-order-button", mainButton: "btn btn-accent classic-order-button classic-order-again", note: "classic-order-note", ask: "classic-order-note classic-order-ask", yes: "btn btn-accent classic-order-button", refusal: "classic-order-error",
    form: {
      form: "classic-order-form", rating: "classic-order-field classic-order-rating", field: "classic-order-field", wrongField: "classic-order-wrong", label: "classic-order-label", help: "classic-order-help", error: "classic-order-error",
      fixedName: "classic-order-fixed-name", check: "classic-order-check", permission: "classic-order-permission", button: "btn btn-accent classic-order-button", refusal: "classic-order-refusal", privacy: "classic-order-privacy",
    },
  },
};
