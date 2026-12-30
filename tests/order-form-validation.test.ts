import { describe, expect, it } from "vitest";
import { localizeServerFieldErrors, validateReservationFields } from "@/app/[locale]/order-form-validation";
import { normalizeMobile } from "@/domain/order-input";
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
    }, "en");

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
    }, "fi");

    expect(errors.mobile).toBe("Kirjoita tähän vain numeroita.");
    expect(errors.email).toBe("Anna kelvollinen sähköpostiosoite.");
    expect(errors.streetAddress).toBe("Täytä tämä pakollinen kenttä.");
    expect(errors.postalCode).toBe("Anna viisinumeroinen postinumero.");
    expect(errors.city).toBe("Anna vähintään 2 merkkiä.");
  });

  it.each(["+358401234567", "0401234567", "358401234567", "00358401234567", "+358 (40) 123-4567"])(
    "accepts the phone format %s that the server normalizes to +358401234567",
    (mobile) => {
      expect(validateReservationFields({ ...validPickup, mobile }, "en").mobile).toBeUndefined();
      expect(normalizeMobile(mobile)).toBe("+358401234567");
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
    expect(validateReservationFields({ ...validPickup, mobile }, "en").mobile).toBe(message);
    expect(() => normalizeMobile(mobile)).toThrow(expect.objectContaining({ fieldErrors: { mobile: code } }));
    expect(localizeServerFieldErrors({ mobile: code }, "en")).toEqual({ mobile: message });
    expect(validateReservationFields({ ...validPickup, mobile }, "fi").mobile).toBe(phoneProblemText.fi[code]);
  });

  it("turns API error codes into localized field messages", () => {
    expect(localizeServerFieldErrors({ mobile: "TOO_BIG", streetAddress: "REQUIRED" }, "en")).toEqual({
      mobile: "Enter a valid phone number.",
      streetAddress: "This field is required.",
    });
  });
});
