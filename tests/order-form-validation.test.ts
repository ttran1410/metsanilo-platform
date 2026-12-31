import { describe, expect, it } from "vitest";
import { localizeServerFieldErrors, validateReservationFields } from "@/app/[locale]/_shop/order-form-validation";
import { normalizeMobile, normalizePostcode } from "@/domain/order-input";
import { phoneProblemText } from "@/app/phone-text";

const validPickup = {
  productId: "product-berries",
  packageId: "package-5l",
  fulfillmentDate: "2099-08-13",
  fulfillmentMethod: "PICKUP" as const,
  customerName: "Test Customer",
  mobile: "+358 40 123 4567",
  email: "test@example.com",
  streetAddress: "",
  postalCode: "",
  city: "",
};

describe("reservation form validation", () => {
  it("returns inline errors for every missing required pickup field", () => {
    const errors = validateReservationFields({
      ...validPickup,
      productId: "",
      packageId: "",
      fulfillmentDate: "",
      customerName: "",
      mobile: "",
    }, "en", "FI");

    expect(errors).toEqual({
      productId: "Choose a product.",
      packageId: "Choose a package.",
      fulfillmentDate: "Choose a pickup or delivery date.",
      customerName: "This field is required.",
      mobile: "This field is required.",
    });
  });

  it("validates delivery-only and formatted contact fields", () => {
    const errors = validateReservationFields({
      ...validPickup,
      fulfillmentMethod: "DELIVERY",
      mobile: "not-a-number",
      email: "invalid",
      streetAddress: "",
      postalCode: "123",
      city: "P",
    }, "fi", "FI");

    expect(errors.mobile).toBe("Kirjoita tähän vain numeroita.");
    expect(errors.email).toBe("Anna kelvollinen sähköpostiosoite.");
    expect(errors.streetAddress).toBe("Täytä tämä pakollinen kenttä.");
    expect(errors.postalCode).toBe("Anna viisinumeroinen postinumero.");
    expect(errors.city).toBe("Anna vähintään 2 merkkiä.");
  });

  it.each(["+358401234567", "0401234567", "358401234567", "00358401234567", "+358 (40) 123-4567"])(
    "accepts the phone format %s that the server normalizes to +358401234567",
    (mobile) => {
      expect(validateReservationFields({ ...validPickup, mobile }, "en", "FI").mobile).toBeUndefined();
      expect(normalizeMobile(mobile, "FI")).toBe("+358401234567");
    },
  );

  it.each([
    ["not-a-number", "INVALID_PHONE", "Write only numbers here."],
    ["040", "PHONE_TOO_SHORT", "The number is too short. Please check it."],
    ["040 555", "PHONE_TOO_SHORT", "The number is too short. Please check it."],
    ["0600 123 456", "PHONE_SERVICE_NUMBER", "This is a service number. Write an ordinary phone number."],
    ["040 123 4567 890", "PHONE_TOO_LONG", "The number is too long. Please check it."],
    ["+0401234567", "PHONE_UNKNOWN_COUNTRY", "We do not know this country code. Please check it."],
  ] as const)("rejects the phone %s like the server does, with the same words", (mobile, code, message) => {
    expect(validateReservationFields({ ...validPickup, mobile }, "en", "FI").mobile).toBe(message);
    expect(() => normalizeMobile(mobile, "FI")).toThrow(expect.objectContaining({ fieldErrors: { mobile: code } }));
    expect(localizeServerFieldErrors({ mobile: code }, "en", "FI")).toEqual({ mobile: message });
    expect(validateReservationFields({ ...validPickup, mobile }, "fi", "FI").mobile).toBe(phoneProblemText.fi[code]);
  });

  it("reads a number without a code with the shop's country, like the server does", () => {
    const problem = (mobile: string) => validateReservationFields({ ...validPickup, mobile }, "en", "NO").mobile;
    // Eight digits are a whole number in Norway and too few for a Finnish mobile.
    expect([problem("406 12 345"), problem("406 12 34"), problem("+358 40 612 345")]).toEqual([undefined, phoneProblemText.en.PHONE_TOO_SHORT, undefined]);
    expect(normalizeMobile("406 12 345", "NO")).toBe("+4740612345");
  });

  it.each([
    ["FI", "28100", true], ["FI", " 28100 ", true], ["FI", "2810", false], ["FI", "281000", false], ["FI", "28 100", false], ["FI", "SW1A 1AA", false],
    ["NO", "0155", true], ["GB", "SW1A 1AA", true], ["GB", "sw1a 1aa", true], ["GB", "SW1A  1AA", true], ["US", "12345-6789", true], ["IE", "D02 AF30", true], ["IS", "101", true], ["NO", "1234567890", true],
    ["NO", "01", false], ["NO", "0-1", false], ["NO", "12345678901", false], ["NO", "0155-", false], ["NO", "-0155", false], ["NO", "0155 Oslo!", false], ["NO", "---", false],
  ] as const)("in %s the postcode %j is fine: %s, in the form and on the server (#1172)", (country, postalCode, fine) => {
    const messages = (["fi", "en"] as const).map((locale) => validateReservationFields({ ...validPickup, fulfillmentMethod: "DELIVERY", streetAddress: "Metsätie 5", postalCode }, locale, country).postalCode);
    if (fine) {
      expect(messages).toEqual([undefined, undefined]);
      expect(normalizePostcode(postalCode, country)).toBe(postalCode.trim());
      return;
    }
    expect(messages).toEqual(country === "FI" ? ["Anna viisinumeroinen postinumero.", "Enter a five-digit postal code."] : ["Tarkista postinumero.", "Check the postal code."]);
    expect(() => normalizePostcode(postalCode, country)).toThrow(expect.objectContaining({ status: 422, fieldErrors: { postalCode: "INVALID_POSTAL_CODE" } }));
    expect(localizeServerFieldErrors({ postalCode: "INVALID_POSTAL_CODE" }, "en", country)).toEqual({ postalCode: messages[1] });
  });

  it("needs no postcode (#1172)", () => {
    for (const country of ["FI", "NO"] as const) {
      expect(validateReservationFields({ ...validPickup, fulfillmentMethod: "DELIVERY", streetAddress: "Metsätie 5" }, "en", country)).toEqual({});
      expect(normalizePostcode(" ", country)).toBeNull();
    }
  });

  it("turns API error codes into localized field messages", () => {
    expect(localizeServerFieldErrors({ mobile: "TOO_BIG", streetAddress: "REQUIRED" }, "en", "FI")).toEqual({
      mobile: "Enter a valid phone number.",
      streetAddress: "This field is required.",
    });
  });
});
