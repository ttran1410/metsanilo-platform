"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { SentOrder } from "@/domain/orders";
import type { PaymentMethod } from "@/domain/payment-methods";
import { readPhone, type PhoneCountry } from "@/domain/phone-number";
import { suggestedFulfillmentDate } from "@/lib/calendar-date";
import { formatEuros, type Locale } from "@/lib/format";
import { canOrderProduct, canOrderVolume, canTakeSeveral, orderableDays, type PublicProduct } from "./catalog";
import { customerValidationCopy, focusFirstCustomerFieldError } from "./customer-form-validation";
import { localizeServerFieldErrors, validateReservationFields, type ReservationField } from "./order-form-validation";
import { changedSizeText, reservationWords, shortDay } from "./reservation-words";
import { isChangedSize, loadProductsNow, refusalText, sendReservation } from "./send-reservation";

/** All that a look needs to show the reservation. */
export type ReservationSetup = {
  locale: Locale;
  products: PublicProduct[];
  pickup: { name: string; address: string; instructions: string; time: string };
  idempotencyKey: string;
  privacyNoticeUrl?: string;
  contact: { phone: string; email: string; hours: string };
  /** The country of a phone number without a code. */
  country: PhoneCountry;
  /** Filled in for a home delivery; empty for none. */
  usualCity: string;
  initialProductId?: string;
  initialPackageId?: string;
  /** Those that staff turned on in Settings. */
  paymentMethods: PaymentMethod[];
  /** The shop's business date (`YYYY-MM-DD`), so date defaults do not depend on the browser clock. */
  today: string;
  /** "Waiting list" is on in Settings: a full day offers it. Only the new looks show it; `classic` gets no new features (#1196). */
  waitingList?: boolean;
  /**
   * The link asked for a berry without free days, and one of its days can be waited for: the new looks open its days.
   * `date`: the link names a day that can still be waited for, such as the chat's "Tell me if Friday frees up", so the
   * new looks open the waiting list form for it (#1200). `newDays`: they open it without a day (#1209).
   */
  waitFor?: { productId: string; packageId: string; date?: string; newDays?: boolean };
};

/** The shop refused the chosen day, berry or size, so what the page offers is out of date (#922). */
const REFUSED_CHOICE = ["DATE_CLOSED", "SOLD_OUT", "CAPACITY_CHANGED", "SAME_DAY_CUTOFF", "NOT_AVAILABLE"];

/**
 * The one-page form of `classic`. The new looks use `use-reservation-steps.ts`. The form names its fields as
 * `validateReservationFields` does, and puts `data-field` around each, so a wrong one can be found.
 */
export function useReservation({ locale, products: loadedProducts, country, idempotencyKey: initialIdempotencyKey, initialProductId, initialPackageId, today }: Pick<ReservationSetup, "locale" | "products" | "country" | "idempotencyKey" | "initialProductId" | "initialPackageId" | "today">) {
  /** The berries as they are now, after a refusal. */
  const [productsNow, setProductsNow] = useState<PublicProduct[]>();
  const products = productsNow ?? loadedProducts;
  // As loaded, so a berry or size that cannot be reserved any more does not take the form away with what was typed.
  const orderableProducts = loadedProducts.filter(canOrderProduct);
  const resolvedInitialProductId = initialProductId && orderableProducts.some((item) => item.id === initialProductId) ? initialProductId : (orderableProducts[0]?.id ?? "");
  const [productId, setProductId] = useState(resolvedInitialProductId);
  const product = products.find((item) => item.id === productId);
  const availablePackages = product?.packages.filter((item) => canOrderVolume(product, item.volumeMl)) ?? [];
  const defaultPackage = availablePackages.find((item) => item.isDefault && item.volumeMl === 10000) ?? availablePackages.find((item) => item.isDefault) ?? availablePackages.find((item) => item.volumeMl === 10000) ?? availablePackages.slice().sort((a, b) => b.volumeMl - a.volumeMl)[0];
  const [packageId, setPackageId] = useState(initialPackageId && availablePackages.some((item) => item.id === initialPackageId) ? initialPackageId : (defaultPackage?.id ?? ""));
  // Also when it fits no day any more, and none when it is gone: another size is the customer's choice.
  const selectedPackage = product?.packages.find((item) => item.id === packageId);
  const [quantity, setQuantity] = useState(1);
  const [date, setDate] = useState("");
  /** After a refusal, no other day is chosen for the customer. */
  const [keepsDay, setKeepsDay] = useState(false);
  const [method, setMethod] = useState<"PICKUP" | "DELIVERY">("PICKUP");
  const [idempotencyKey, setIdempotencyKey] = useState(initialIdempotencyKey);
  const [submitting, setSubmitting] = useState(false);
  /** `reveal` moves to the message; with a wrong field the form moves there instead. `paused`: the web shop takes no orders, so sending again cannot work. */
  const [error, setError] = useState<{ message: string; reveal: boolean; paused?: boolean }>();
  const errorRef = useRef<HTMLDivElement>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ReservationField, string>>>({});
  const [receipt, setReceipt] = useState<SentOrder>();
  const receiptHeadingRef = useRef<HTMLHeadingElement>(null);

  // The submit bar is far below the message (#729) and the confirmation (#918).
  useEffect(() => {
    const target = receipt ? receiptHeadingRef.current : error?.reveal ? errorRef.current : null;
    target?.scrollIntoView({ block: "center" });
    target?.focus({ preventScroll: true });
  }, [error, receipt]);

  const subtotalCents = (selectedPackage?.priceCents ?? 0) * quantity;
  const totalLitres = ((selectedPackage?.volumeMl ?? 0) * quantity) / 1000;

  const orderableDates = useMemo(
    () => product ? orderableDays(product, (selectedPackage?.volumeMl ?? Infinity) * quantity) : [],
    [product, selectedPackage, quantity],
  );
  const defaultDate = suggestedFulfillmentDate(orderableDates.map((item) => item.date), today) ?? "";
  const selectedDate = date && orderableDates.some((item) => item.date === date) ? date : keepsDay ? "" : defaultDate;

  function changeProduct(nextId: string) {
    const next = products.find((item) => item.id === nextId);
    setProductId(nextId);
    const packages = next?.packages.filter((item) => canOrderVolume(next, item.volumeMl)) ?? [];
    const nextPackage = packages.find((item) => item.isDefault) ?? packages.find((item) => item.volumeMl === 10000) ?? packages.slice().sort((a, b) => b.volumeMl - a.volumeMl)[0];
    setPackageId(nextPackage?.id ?? "");
    setQuantity(1);
    setDate("");
    setKeepsDay(false);
  }

  function changePackage(nextId: string) {
    setPackageId(nextId);
    setQuantity(1);
    setDate("");
    setKeepsDay(false);
  }

  const changeQuantity = (next: number) => setQuantity(Math.max(1, Math.min(100, Math.trunc(next) || 1)));

  function clearFieldError(field: string) {
    if (!(field in fieldErrors)) return;
    setFieldErrors((current) => {
      const next = { ...current };
      delete next[field as ReservationField];
      return next;
    });
  }

  function handleFormChange(event: React.FormEvent<HTMLFormElement>) {
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
      clearFieldError(target.name);
    }
  }

  function showFieldErrors(nextErrors: Partial<Record<ReservationField, string>>, form: HTMLFormElement) {
    setFieldErrors(nextErrors);
    focusFirstCustomerFieldError(form, nextErrors);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!product || !selectedPackage || !selectedDate || !orderableDates.some((item) => item.date === selectedDate)) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const mobile = String(values.get("mobile") ?? "");
    const validationErrors = validateReservationFields({
      productId,
      packageId: selectedPackage?.id ?? "",
      fulfillmentDate: selectedDate,
      fulfillmentMethod: method,
      customerName: String(values.get("customerName") ?? ""),
      mobile,
      email: String(values.get("email") ?? ""),
      streetAddress: String(values.get("streetAddress") ?? ""),
      postalCode: String(values.get("postalCode") ?? ""),
      city: String(values.get("city") ?? ""),
    }, locale, country);

    if (Object.keys(validationErrors).length > 0) {
      setError({ message: customerValidationCopy[locale].checkHighlighted, reveal: false });
      showFieldErrors(validationErrors, form);
      return;
    }

    setSubmitting(true);
    setError(undefined);
    setFieldErrors({});
    const payload = {
      locale,
      productId,
      packageId: selectedPackage?.id,
      quantity,
      fulfillmentDate: selectedDate,
      fulfillmentMethod: method,
      customerName: values.get("customerName"),
      // With its code, so it stays the same number when the shop has moved since this page was opened.
      mobile: readPhone(mobile, country).saved,
      email: values.get("email"),
      streetAddress: method === "DELIVERY" ? values.get("streetAddress") : undefined,
      postalCode: method === "DELIVERY" ? values.get("postalCode") : undefined,
      city: method === "DELIVERY" ? values.get("city") : undefined,
      notes: values.get("notes"),
      marketingConsent: values.get("marketingConsent") === "true",
      idempotencyKey,
      shownSubtotalCents: subtotalCents,
      shownVolumeMl: selectedPackage.volumeMl * quantity,
    };
    const answer = await sendReservation(payload);
    const refusedChoice = !answer.receipt && REFUSED_CHOICE.includes(answer.code ?? "");
    const loaded = refusedChoice || (!answer.receipt && isChangedSize(answer.code)) ? await loadProductsNow(locale) : undefined;
    setSubmitting(false);
    if (answer.receipt) {
      setReceipt(answer.receipt);
      setIdempotencyKey(crypto.randomUUID());
      return;
    }
    const next = loaded?.find((item) => item.id === productId)?.packages.find((item) => item.id === selectedPackage.id);
    if (loaded && next && !refusedChoice) return showChangedSize(loaded, next, selectedPackage);
    const changed = loaded && refusedChoice ? showChoicesNow(loaded, next, selectedPackage) : undefined;
    const serverErrors = localizeServerFieldErrors(answer.fieldErrors, locale, country);
    setError({ message: [refusalText(answer.code, locale), changed].filter(Boolean).join(" "), reveal: Object.keys(serverErrors).length === 0, paused: answer.code === "SHOP_PAUSED" });
    showFieldErrors(serverErrors, form);
  }

  /** Shows the berries, sizes and days as they are now (#922). The day stays chosen only while it has room. Returns what changed about the size, if anything. */
  function showChoicesNow(loaded: PublicProduct[], next: PublicProduct["packages"][number] | undefined, was: PublicProduct["packages"][number]) {
    const count = next && canTakeSeveral(next) ? quantity : 1;
    setProductsNow(loaded);
    setQuantity(count);
    setDate((current) => current || selectedDate);
    setKeepsDay(true);
    if (!next || (next.priceCents === was.priceCents && next.volumeMl === was.volumeMl)) return undefined;
    const words = changedSizeText({ ...was, quantity }, { ...next, quantity: count }, locale, formatEuros);
    return `${words.title}. ${words.before}`;
  }

  /** The size has another price or other litres now (#1365, #1366): the form shows them, and the customer sends again, or chooses a day that has room. */
  function showChangedSize(loaded: PublicProduct[], next: PublicProduct["packages"][number], was: PublicProduct["packages"][number]) {
    const count = canTakeSeveral(next) ? quantity : 1;
    const words = changedSizeText({ ...was, quantity }, { ...next, quantity: count }, locale, formatEuros);
    const { berry: noRoom } = reservationWords[locale].lost;
    const fits = !!product && orderableDays(product, next.volumeMl * count).some((item) => item.date === selectedDate);
    const sizes = loaded.flatMap((item) => item.packages);
    setProductsNow(products.map((item) => ({ ...item, packages: item.packages.map((size) => sizes.find(({ id }) => id === size.id) ?? size) })));
    setPackageId(next.id);
    setQuantity(count);
    setDate(selectedDate);
    setKeepsDay(true);
    setError({ message: [`${words.title}.`, words.before, ...fits ? [words.next] : [`${noRoom.title(shortDay(selectedDate, locale))}.`, noRoom.text]].filter(Boolean).join(" "), reveal: true });
  }

  return {
    /** No berry can be reserved online now. */
    closed: orderableProducts.length === 0,
    products, product, productId, changeProduct,
    selectedPackage, changePackage,
    quantity, changeQuantity,
    orderableDates, selectedDate, setDate,
    method, setMethod,
    subtotalCents, totalLitres,
    submit, submitting, handleFormChange,
    error, errorRef, fieldErrors,
    receipt, receiptHeadingRef,
  };
}
