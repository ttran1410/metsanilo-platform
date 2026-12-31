import { readPhone, type PhoneCountry, type PhoneProblem } from "@/domain/phone-number";
import { hasFiveDigitPostcodes, isPostcode } from "@/domain/postcode";
import type { Locale } from "@/lib/format";
import { phoneProblemText } from "../../phone-text";
import { customerValidationCopy } from "./customer-form-validation";

export type ReservationField =
  | "productId"
  | "packageId"
  | "fulfillmentDate"
  | "customerName"
  | "mobile"
  | "email"
  | "streetAddress"
  | "postalCode"
  | "city";

export type ReservationValidationValues = {
  productId: string;
  packageId: string;
  fulfillmentDate: string;
  fulfillmentMethod: "PICKUP" | "DELIVERY";
  customerName: string;
  mobile: string;
  email: string;
  streetAddress: string;
  postalCode: string;
  city: string;
};

const messages = {
  fi: {
    selectProduct: "Valitse tuote.",
    selectPackage: "Valitse pakkaus.",
    selectDate: "Valitse nouto- tai toimituspäivä.",
  },
  en: {
    selectProduct: "Choose a product.",
    selectPackage: "Choose a package.",
    selectDate: "Choose a pickup or delivery date.",
  },
} satisfies Record<Locale, Record<string, string>>;

const postcodeError = (locale: Locale, country: PhoneCountry) => customerValidationCopy[locale][hasFiveDigitPostcodes(country) ? "invalidPostalCode" : "checkPostalCode"];

export function validEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function validateReservationFields(values: ReservationValidationValues, locale: Locale, country: PhoneCountry) {
  const t = { ...customerValidationCopy[locale], ...messages[locale] };
  const errors: Partial<Record<ReservationField, string>> = {};
  const customerName = values.customerName.trim();
  const mobile = values.mobile.trim();
  // The server reads numbers with the same rule, so the form accepts exactly what the API stores.
  const phoneProblem = readPhone(mobile, country).problem;
  const email = values.email.trim();
  const streetAddress = values.streetAddress.trim();
  const postalCode = values.postalCode.trim();
  const city = values.city.trim();

  if (!values.productId) errors.productId = t.selectProduct;
  if (!values.packageId) errors.packageId = t.selectPackage;
  if (!values.fulfillmentDate) errors.fulfillmentDate = t.selectDate;
  if (!customerName) errors.customerName = t.required;
  else if (customerName.length < 2) errors.customerName = t.tooShort;
  if (!mobile) errors.mobile = t.required;
  else if (phoneProblem) errors.mobile = phoneProblemText[locale][phoneProblem];
  if (email && !validEmail(email)) errors.email = t.invalidEmail;

  if (values.fulfillmentMethod === "DELIVERY") {
    if (!streetAddress) errors.streetAddress = t.required;
    else if (streetAddress.length < 2) errors.streetAddress = t.tooShort;
    if (postalCode && !isPostcode(postalCode, country)) errors.postalCode = postcodeError(locale, country);
    if (city && city.length < 2) errors.city = t.tooShort;
  }

  return errors;
}

export function localizeServerFieldErrors(errors: Record<string, string> | undefined, locale: Locale, country: PhoneCountry) {
  const t = { ...customerValidationCopy[locale], ...messages[locale] };
  const localized: Partial<Record<ReservationField, string>> = {};

  for (const [field, code] of Object.entries(errors ?? {})) {
    if (!(field in {
      productId: true,
      packageId: true,
      fulfillmentDate: true,
      customerName: true,
      mobile: true,
      email: true,
      streetAddress: true,
      postalCode: true,
      city: true,
    })) continue;

    const key = field as ReservationField;
    if (key === "productId") localized[key] = t.selectProduct;
    else if (key === "packageId") localized[key] = t.selectPackage;
    else if (key === "fulfillmentDate") localized[key] = t.selectDate;
    else if (key === "mobile") localized[key] = phoneProblemText[locale][code as PhoneProblem] ?? t.invalidPhone;
    else if (key === "email") localized[key] = t.invalidEmail;
    else if (key === "postalCode") localized[key] = postcodeError(locale, country);
    else if (code === "REQUIRED") localized[key] = t.required;
    else if (key === "customerName" || key === "streetAddress" || key === "city") localized[key] = t.tooShort;
  }

  return localized;
}
