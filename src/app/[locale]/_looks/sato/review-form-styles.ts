import type { ReviewFormStyles } from "../../_shop/review-form";

/** Not in a client file: a server page would get only a reference to it. */
export const reviewFormStyles: ReviewFormStyles = {
  form: "sato-form", rating: "sato-field sato-rating", field: "sato-field", wrongField: "sato-field-wrong", label: "sato-field-name", help: "sato-field-help", error: "sato-error",
  fixedName: "sato-fixed-name", check: "sato-check", permission: "sato-permission", button: "sato-button", refusal: "sato-note sato-note-bad", privacy: "sato-legal",
};
