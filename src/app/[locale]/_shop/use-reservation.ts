"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { OrderReceipt } from "@/domain/orders";
import { readPhone, type PhoneCountry } from "@/domain/phone-number";
import { suggestedFulfillmentDate } from "@/lib/calendar-date";
import type { Locale } from "@/lib/format";
import { copy } from "@/lib/i18n";
import { canOrderProduct, canOrderVolume, orderableDays, type PublicProduct } from "./catalog";
import { customerValidationCopy, focusFirstCustomerFieldError } from "./customer-form-validation";
import { localizeServerFieldErrors, validateReservationFields, type ReservationField } from "./order-form-validation";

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
  /** The shop's business date (`YYYY-MM-DD`), so date defaults do not depend on the browser clock. */
  today: string;
};

/** What the customer can do after a refusal, by server code. The server's own message can be meant for staff. */
const refusalCopy = {
  fi: {
    SAME_DAY_CUTOFF: "Saman päivän varaukset ovat sulkeutuneet. Valitse toinen päivä.",
    SOLD_OUT: "Tälle päivälle ei ole enää riittävästi kapasiteettia. Valitse toinen päivä.",
    CAPACITY_CHANGED: "Tälle päivälle ei ole enää riittävästi kapasiteettia. Valitse toinen päivä.",
    DATE_CLOSED: "Tätä päivää ei voi enää varata. Valitse toinen päivä tai marja, tai ota meihin yhteyttä.",
    IDEMPOTENCY_CONFLICT: "Olemme ehkä jo saaneet varauksesi. Ota meihin yhteyttä ennen kuin lähetät uuden pyynnön.",
  },
  en: {
    SAME_DAY_CUTOFF: "Same-day reservations are closed. Please choose another date.",
    SOLD_OUT: "There is no longer enough capacity for this date. Please choose another date.",
    CAPACITY_CHANGED: "There is no longer enough capacity for this date. Please choose another date.",
    DATE_CLOSED: "This date can no longer be reserved. Please choose another date or berry, or contact us.",
    IDEMPOTENCY_CONFLICT: "We may already have your reservation. Please contact us before you send another request.",
  },
} satisfies Record<Locale, Record<string, string>>;

/**
 * The reservation of every look: what is chosen, the checks, and sending. A look draws the fields. It names them as
 * `validateReservationFields` does, and puts `data-field` around each, so a wrong one can be found.
 */
export function useReservation({ locale, products, country, idempotencyKey: initialIdempotencyKey, initialProductId, initialPackageId, today }: Pick<ReservationSetup, "locale" | "products" | "country" | "idempotencyKey" | "initialProductId" | "initialPackageId" | "today">) {
  const t = copy[locale];
  const orderableProducts = products.filter(canOrderProduct);
  const resolvedInitialProductId = initialProductId && orderableProducts.some((item) => item.id === initialProductId) ? initialProductId : (orderableProducts[0]?.id ?? "");
  const [productId, setProductId] = useState(resolvedInitialProductId);
  const product = products.find((item) => item.id === productId);
  const availablePackages = product?.packages.filter((item) => canOrderVolume(product, item.volumeMl)) ?? [];
  const defaultPackage = availablePackages.find((item) => item.isDefault && item.volumeMl === 10000) ?? availablePackages.find((item) => item.isDefault) ?? availablePackages.find((item) => item.volumeMl === 10000) ?? availablePackages.slice().sort((a, b) => b.volumeMl - a.volumeMl)[0];
  const [packageId, setPackageId] = useState(initialPackageId && availablePackages.some((item) => item.id === initialPackageId) ? initialPackageId : (defaultPackage?.id ?? ""));
  const selectedPackage = availablePackages.find((item) => item.id === packageId) ?? defaultPackage;
  const [quantity, setQuantity] = useState(1);
  const [date, setDate] = useState("");
  const [method, setMethod] = useState<"PICKUP" | "DELIVERY">("PICKUP");
  const [idempotencyKey, setIdempotencyKey] = useState(initialIdempotencyKey);
  const [submitting, setSubmitting] = useState(false);
  /** `reveal` moves to the message; with a wrong field the form moves there instead. `paused`: the web shop takes no orders, so sending again cannot work. */
  const [error, setError] = useState<{ message: string; reveal: boolean; paused?: boolean }>();
  const errorRef = useRef<HTMLDivElement>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ReservationField, string>>>({});
  const [receipt, setReceipt] = useState<OrderReceipt>();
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
  const selectedDate = date && orderableDates.some((item) => item.date === date) ? date : defaultDate;

  function changeProduct(nextId: string) {
    const next = products.find((item) => item.id === nextId);
    setProductId(nextId);
    const packages = next?.packages.filter((item) => canOrderVolume(next, item.volumeMl)) ?? [];
    const nextPackage = packages.find((item) => item.isDefault) ?? packages.find((item) => item.volumeMl === 10000) ?? packages.slice().sort((a, b) => b.volumeMl - a.volumeMl)[0];
    setPackageId(nextPackage?.id ?? "");
    setQuantity(1);
    setDate("");
  }

  function changePackage(nextId: string) {
    setPackageId(nextId);
    setQuantity(1);
    setDate("");
  }

  const changeQuantity = (next: number) => setQuantity(Math.max(1, Math.min(100, next || 1)));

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
    };
    try {
      const response = await fetch("/api/public/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json();
      if (!response.ok) {
        const serverErrors = localizeServerFieldErrors(body.fieldErrors, locale, country);
        setError({ message: (refusalCopy[locale] as Record<string, string>)[body.code] ?? t.error, reveal: Object.keys(serverErrors).length === 0, paused: body.code === "SHOP_PAUSED" });
        showFieldErrors(serverErrors, form);
        return;
      }
      setReceipt(body.data);
      setIdempotencyKey(crypto.randomUUID());
    } catch {
      setError({ message: t.error, reveal: true });
    } finally {
      setSubmitting(false);
    }
  }

  return {
    /** No berry can be reserved online now. */
    closed: orderableProducts.length === 0,
    product, productId, changeProduct,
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
