import { useEffect, useState } from "react";
import type { products } from "@/db/schema";
import { CONTACT_FIELDS, nameFits, searchedName, type ContactField } from "@/domain/customer-search";
import type { CustomerQuestion } from "@/domain/order-customer";
import { normalizeEmail, normalizeMobile } from "@/domain/order-input";
import { readPhone, type PhoneProblem } from "@/domain/phone-number";
import { hasFiveDigitPostcodes, isPostcode } from "@/domain/postcode";
import { phoneProblemText } from "../../../phone-text";
import type { CustomerRow } from "../../customers/types/customer-row";
import { FALLBACK_ORDER_SOURCES, getAdminOrderSources } from "../../shared/reference-data-cache";
import { AdminRequestError, adminRequest } from "../../shared/admin-response";
import { shopCountry, usualCity } from "../../shared/shop-location";
import { parseEuros } from "../detail/order-facts";
import { orderLitres, orderMoney } from "../list/order-presentation";
import type { OrderDay } from "./use-order-stock";

/** What the forms for a new, a changed and a past order share (#947). The field names are those of the API. */

export type FormPackage = { id: string; labelEn: string; volumeMl: number; priceCents: number; active: boolean };
export type FormProduct = { product: Pick<typeof products.$inferSelect, "id" | "nameEn" | "color" | "active">; packages: FormPackage[] };

export type OrderDraft = {
  customerName: string; mobile: string; email: string; facebookProfile: string; orderSource: string; locale: "fi" | "en";
  productId: string; packageId: string; quantity: number;
  fulfillmentDate: string; fulfillmentMethod: "PICKUP" | "DELIVERY";
  streetAddress: string; postalCode: string; city: string; deliveryFee: string;
};
export type OrderFieldErrors = Partial<Record<keyof OrderDraft | "completedAt" | "paymentAmountCents" | "reason", string>>;
export type SetDraft = (change: Partial<OrderDraft>) => void;

/** The first berry with its default package. The server lists the default package first. */
export function emptyDraft(products: FormProduct[], fulfillmentDate: string): OrderDraft {
  return {
    customerName: "", mobile: "", email: "", facebookProfile: "", orderSource: "PHONE", locale: "fi",
    productId: products[0]?.product.id ?? "", packageId: products[0]?.packages[0]?.id ?? "", quantity: 1,
    fulfillmentDate, fulfillmentMethod: "PICKUP", streetAddress: "", postalCode: "", city: usualCity(), deliveryFee: "",
  };
}

/** The first berry that can be ordered on `date`, with its default package or else one that fits (#1151). */
export function firstOrderable(products: FormProduct[], days: OrderDay[], date: string): Pick<OrderDraft, "productId" | "packageId"> | undefined {
  for (const { product, packages } of products) {
    const day = days.find((row) => row.productId === product.id && row.date === date);
    if (!day || day.refusal) continue;
    const pack = packages.find(({ volumeMl }) => day.remainingMl === null || volumeMl <= day.remainingMl);
    if (pack) return { productId: product.id, packageId: pack.id };
  }
}

/** A changed field loses its error. */
export function useOrderDraft(initial: OrderDraft) {
  const [start, setStart] = useState(initial);
  const [draft, setDraft] = useState(start);
  const [errors, setErrors] = useState<OrderFieldErrors>({});
  const set: SetDraft = (change) => {
    setDraft((old) => ({ ...old, ...change }));
    setErrors((old) => Object.fromEntries(Object.entries(old).filter(([field]) => !(field in change))));
  };
  /** Starts with other values. It keeps what somebody entered, and does not count as entered itself. */
  const startWith = (change: Partial<OrderDraft>) => {
    setStart((old) => ({ ...old, ...change }));
    setDraft((old) => ({ ...old, ...change }));
  };
  /** Somebody entered something. */
  const changed = (Object.keys(draft) as Array<keyof OrderDraft>).some((field) => draft[field] !== start[field]);
  return { draft, set, startWith, changed, errors, setErrors };
}

/* A saved customer */

/** What a saved customer fills in, or an empty form without one. */
export const customerValues = (customer: CustomerRow | null, customerName = customer?.name ?? "") => ({
  customerName, mobile: customer?.mobile ?? "", email: customer?.email ?? "", facebookProfile: customer?.facebookProfile ?? "", locale: customer?.preferredLanguage ?? "fi" as const,
  fulfillmentMethod: customer?.preferredFulfillmentMethod ?? "PICKUP" as const, streetAddress: customer?.streetAddress ?? "", postalCode: customer?.postalCode ?? "", city: customer?.city || usualCity(),
});
type CustomerValues = ReturnType<typeof customerValues>;
type CustomerValue = keyof CustomerValues;
const ADDRESS = ["streetAddress", "postalCode", "city"] as const;
const isOneOf = <Field extends CustomerValue>(fields: readonly Field[], field: CustomerValue): field is Field => (fields as readonly CustomerValue[]).includes(field);

export const savedMobile = (text: string) => readPhone(text, shopCountry()).saved;
const isSame = (field: CustomerValue, one: string, other: string) => field === "mobile" ? savedMobile(one) !== undefined && savedMobile(one) === savedMobile(other) : field === "email" ? normalizeEmail(one) === normalizeEmail(other) : one.trim() === other.trim();
/** A whole contact detail, not only the start of one that somebody searched with. */
export const isWhole = (field: ContactField, text: string) => field === "mobile" ? savedMobile(text) !== undefined : field === "email" ? EMAIL.test(text.trim()) : text.trim().length > 2;

/** Who of the customer's people orders: the one somebody wrote or searched for, else the first name (#1175). */
function nameOf(customer: CustomerRow, draft: OrderDraft, searched: CustomerValue | undefined) {
  const written = searched !== "customerName" && draft.customerName.trim();
  if (written) return [customer.name, ...customer.secondNames ?? []].find((name) => nameFits(written, name)) ?? customer.name;
  return searched ? searchedName(draft[searched], customer, shopCountry()) : customer.name;
}

/**
 * What choosing `customer` changes in the form (#1174). What somebody wrote stays; only the text they searched with, in
 * `searched`, gives way. An address stays or changes as a whole. `onlyEmpty` is for a past order. In a saved `order` only
 * the name and contact details change, and what it had already gives way too (#1178).
 * It keeps its own number when the customer has none, and all its details when the customer has none at all.
 */
function fillFrom(customer: CustomerRow, draft: OrderDraft, searched: CustomerValue | undefined, onlyEmpty: boolean, order: OrderDraft | undefined): Partial<CustomerValues> {
  const [saved, empty] = [customerValues(customer, nameOf(customer, draft, searched)), customerValues(null)];
  if (order && CONTACT_FIELDS.every((field) => !saved[field])) for (const field of CONTACT_FIELDS) saved[field] = order[field];
  else if (order && !saved.mobile) saved.mobile = order.mobile;
  const isWritten = (field: CustomerValue) => draft[field].trim() !== empty[field] && draft[field] !== order?.[field];
  const stays = (field: CustomerValue) => {
    if (isOneOf(ADDRESS, field)) return ADDRESS.some(isWritten);
    if (!isWritten(field)) return false;
    if (isSame(field, draft[field], saved[field])) return true;
    if (field === searched) return false;
    if (isOneOf(CONTACT_FIELDS, field)) return onlyEmpty || !saved[field] || isWhole(field, draft[field]);
    if (field === "customerName") return onlyEmpty || !nameFits(draft.customerName, saved.customerName);
    return true;
  };
  const fields = (order ? ["customerName", ...CONTACT_FIELDS] as const : Object.keys(saved) as CustomerValue[]).filter((field) => !stays(field) && !(onlyEmpty && (field === "locale" || field === "fulfillmentMethod")));
  return Object.fromEntries(fields.map((field) => [field, saved[field]]));
}

/** The customer of the order. `choose` fills in the form. `choose(null)` puts back what was there before, where nobody changed it since. */
export function useSavedCustomer(draft: OrderDraft, set: SetDraft, { start = null, onlyEmpty = false, order }: { /** The form was opened for this customer, and starts with their `customerValues`. */ start?: CustomerRow | null; onlyEmpty?: boolean; /** The saved order that is edited, as it was opened. */ order?: OrderDraft } = {}) {
  const [customer, setCustomer] = useState(start);
  const [filled, setFilled] = useState<Partial<CustomerValues>>(() => start ? customerValues(start) : {});
  const [before, setBefore] = useState<CustomerValues>(() => customerValues(null));
  /** With `replaceName` the order gets the customer's name, whatever was written. */
  function choose(chosen: CustomerRow | null, searched?: CustomerValue, { replaceName = false } = {}) {
    const restored: Partial<OrderDraft> = Object.fromEntries((Object.keys(filled) as CustomerValue[]).filter((field) => draft[field] === filled[field]).map((field) => [field, before[field]]));
    const written = { ...draft, ...restored };
    const values = chosen ? fillFrom(chosen, replaceName ? { ...written, customerName: "" } : written, searched, onlyEmpty, order) : {};
    setCustomer(chosen);
    setFilled(values);
    // The text somebody searched with was no detail of the order.
    setBefore({ ...written, ...(searched && { [searched]: (order ?? customerValues(null))[searched] }) });
    set({ ...restored, ...values });
  }
  return { customer, choose };
}

/** The active sources, and `current` also when it is no longer one of them. */
export function useOrderSources(current?: string) {
  const [sources, setSources] = useState(FALLBACK_ORDER_SOURCES);
  useEffect(() => {
    let mounted = true;
    void getAdminOrderSources().then((rows) => { if (mounted && rows?.length) setSources(rows.filter(({ active, key }) => active || key === current)); });
    return () => { mounted = false; };
  }, [current]);
  return !current || sources.some(({ key }) => key === current) ? sources : [...sources, { key: current, labelEn: current }];
}

/** The server takes several packages of this size only. */
export const canOrderSeveral = (pack: FormPackage | undefined) => pack?.volumeMl === 10_000;
export const findPackage = (products: FormProduct[], { productId, packageId }: Pick<OrderDraft, "productId" | "packageId">) => products.find(({ product }) => product.id === productId)?.packages.find(({ id }) => id === packageId);
/** Two orders with the same key hold the same berries. */
export const itemKey = ({ productId, packageId, quantity }: Pick<OrderDraft, "productId" | "packageId" | "quantity">) => `${productId}/${packageId}/${quantity}`;
export const packagesText = (quantity: number, volumeMl: number) => `${quantity} × ${orderLitres(volumeMl)}`;

/** The berries, their price and their litres as the form showed them. */
export type Shown = { item: string; cents: number; volumeMl: number };
/** The shop's price or litres are not the ones the form showed (#1367). A size that is no longer 10 L cannot be ordered twice. */
export const isChangedPackage = (code: string | undefined) => code === "PACKAGE_CHANGED" || code === "INVALID_QUANTITY";

/** What the refusal says once the form has the new catalog. `before` is what was refused, `now` what the form shows. */
export function changedPackageText(before: Shown, now: Shown, { several }: { several: boolean }) {
  const same = before.item === now.item;
  return [
    same && before.cents !== now.cents && `The price was ${orderMoney(before.cents)} and is now ${orderMoney(now.cents)}.`,
    same && before.volumeMl !== now.volumeMl && `The litres were ${orderLitres(before.volumeMl)} and are now ${orderLitres(now.volumeMl)}.`,
    (!same || (before.cents === now.cents && before.volumeMl === now.volumeMl)) && "The price or the litres of this size have changed.",
    !several && Number(now.item.split("/")[2]) > 1 && "Only the 10 litre package can be ordered more than once, so choose one.",
    "Everything you wrote is still here. Check it and save again.",
  ].filter(Boolean).join(" ");
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function contactErrors({ customerName, mobile, email, facebookProfile, orderSource }: OrderDraft): OrderFieldErrors {
  const phoneProblem = readPhone(mobile, shopCountry()).problem;
  return {
    ...(customerName.trim().length < 2 && { customerName: "Write the customer's name." }),
    ...(mobile.trim() ? phoneProblem && { mobile: phoneProblemText.en[phoneProblem] } : !email.trim() && !facebookProfile.trim() && { mobile: "Write a phone number, an email or a Facebook name." }),
    ...(email.trim() && !EMAIL.test(email.trim()) && { email: FIELD_ERRORS.email }),
    ...(orderSource === "FACEBOOK" && !facebookProfile.trim() && { facebookProfile: "Write the customer's Facebook name." }),
  };
}

const postcodeError = () => hasFiveDigitPostcodes(shopCountry()) ? "Write five digits." : "Check the postcode.";

/** A postcode that is saved already is not checked, so an older order stays editable (#1172). */
export function deliveryErrors({ fulfillmentMethod, streetAddress, postalCode, city, deliveryFee }: OrderDraft, { address = true, whole = false, fee = false, savedPostcode = "" } = {}): OrderFieldErrors {
  if (fulfillmentMethod !== "DELIVERY") return {};
  return {
    ...(address && streetAddress.trim().length < 2 && { streetAddress: "Write the street address." }),
    ...(postalCode.trim() ? postalCode.trim() !== savedPostcode.trim() && !isPostcode(postalCode, shopCountry()) && { postalCode: postcodeError() } : whole && { postalCode: "The profile needs the postcode." }),
    ...(whole && !city.trim() && { city: "The profile needs the city." }),
    ...(deliveryFee.trim() ? parseEuros(deliveryFee) === null && { deliveryFee: "Write the fee, such as 8 or 7,50." } : fee && { deliveryFee: "Enter the fee, or 0 if it was free." }),
  };
}

/** The contact details as the server stores them. */
export const contactValues = ({ customerName, mobile, email, facebookProfile }: OrderDraft) => ({ customerName: customerName.trim(), mobile: normalizeMobile(mobile, shopCountry()) ?? undefined, email: normalizeEmail(email) ?? undefined, facebookProfile: facebookProfile.trim() || undefined });
export const deliveryValues = ({ fulfillmentMethod, streetAddress, postalCode, city, deliveryFee }: OrderDraft) => fulfillmentMethod === "PICKUP" ? { deliveryFeeCents: 0 } : { streetAddress: streetAddress.trim() || undefined, postalCode: postalCode.trim() || undefined, city: city.trim() || undefined, deliveryFeeCents: parseEuros(deliveryFee) ?? undefined };

const FIELD_ERRORS = {
  customerName: "Write the customer's name.",
  mobile: "Write a phone number, such as 040 123 4567.",
  email: "Write an email address, such as name@example.com.",
  streetAddress: "Write the street address.",
  fulfillmentDate: "Choose another day.",
  completedAt: "Enter a time that has passed.",
  paymentAmountCents: "Check the amount.",
  reason: "Write a short reason.",
} satisfies OrderFieldErrors;

export type SaveFailure = { title: string; text: string; code?: string; /** No usable answer came, so it may have been saved. */ unknown: boolean; fields: OrderFieldErrors; /** What has to be answered about the customer first. */ question?: CustomerQuestion };

/** Sends the form once. A refusal says which fields to fix; a lost answer says that nobody knows. */
export async function saveOrderForm<Saved>(path: string, method: "POST" | "PATCH", body: unknown): Promise<{ saved: Saved } | { failure: SaveFailure }> {
  try {
    const saved = await adminRequest<Saved | undefined>(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (saved) return { saved };
  } catch (error) {
    if (error instanceof AdminRequestError && error.status < 500) {
      const { code, message, fieldErrors = {}, detail } = error;
      const question = code === "CUSTOMER_QUESTION_OPEN" ? (detail as { question: CustomerQuestion }).question : undefined;
      const fields: OrderFieldErrors = Object.fromEntries(Object.entries(FIELD_ERRORS).filter(([field]) => field in fieldErrors));
      if (fieldErrors.mobile in phoneProblemText.en) fields.mobile = phoneProblemText.en[fieldErrors.mobile as PhoneProblem];
      if ("postalCode" in fieldErrors) fields.postalCode = postcodeError();
      if ("deliveryFeeCents" in fieldErrors) fields.deliveryFee = "Enter the fee, or 0 if it was free.";
      if ("source" in fieldErrors) fields.orderSource = "This one is not in use any more. Choose another one.";
      return { failure: { title: "Not saved.", text: message, code, unknown: false, fields, question } };
    }
  }
  return { failure: { title: "The connection failed, so we do not know if the order was saved.", text: "Try again: it will not be saved twice.", unknown: true, fields: {} } };
}
