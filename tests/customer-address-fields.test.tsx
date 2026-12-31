// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { CustomerAddressFields } from "@/app/[locale]/_looks/classic/customer-address-fields";

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
const city = () => container.querySelector<HTMLInputElement>('input[name="city"]')!;

/* The city of a home delivery (#1157). */
it.each([["fi", "Vaihda, jos osoite on muualla."], ["en", "Change it if the address is elsewhere."]] as const)("starts with the usual city, says that it can change, and is replaced by typing in %s", async (locale, hint) => {
  await act(async () => root.render(<CustomerAddressFields country="FI" fulfillmentMethod="DELIVERY" locale={locale} usualCity="Ulvila" />));
  // Chrome fills in a saved address only over an empty field, or over a value that is the placeholder too.
  expect([city().value, city().placeholder, city().autocomplete]).toEqual(["Ulvila", "Ulvila", "address-level2"]);
  expect(container.textContent).toContain(hint);
  await act(async () => city().focus());
  expect([city().selectionStart, city().selectionEnd]).toEqual([0, "Ulvila".length]);
});

it("starts empty, without the hint, when the shop has no usual city", async () => {
  await act(async () => root.render(<CustomerAddressFields country="FI" fulfillmentMethod="DELIVERY" locale="en" usualCity="" />));
  expect([city().value, city().placeholder]).toEqual(["", ""]);
  expect(container.textContent).not.toContain("elsewhere");
});

it("opens the keyboard with numbers only where a postcode is five digits (#1172)", async () => {
  const postcode = () => container.querySelector<HTMLInputElement>('input[name="postalCode"]')!;
  await act(async () => root.render(<CustomerAddressFields country="FI" fulfillmentMethod="DELIVERY" />));
  expect([postcode().inputMode, postcode().maxLength, postcode().placeholder]).toEqual(["numeric", 5, "28100"]);
  await act(async () => root.render(<CustomerAddressFields country="GB" fulfillmentMethod="DELIVERY" />));
  expect([postcode().inputMode, postcode().maxLength, postcode().pattern, postcode().placeholder]).toEqual(["", 20, "", ""]);
});
