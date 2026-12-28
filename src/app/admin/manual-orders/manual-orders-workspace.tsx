"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AdminNotice, AdminPageHeader } from "../presentation";
import { normalizeEmail, normalizeMobile } from "@/domain/order-input";
import { CustomerAddressFields } from "@/app/customer-address-fields";
import { FALLBACK_ORDER_SOURCES, getAdminOrderSources } from "../shared/reference-data-cache";
import { formatAdminQueryError } from "../shared/admin-query-result";
import { getAdminQuery } from "../shared/query-cache";
import { bilingualName } from "../seasons/season-model";
import { instantInTimezone, todayInTimezone } from "@/lib/format";
import { permissionLabel } from "@/lib/permissions";

import { OrderDayNotice } from "./order-day-notice";
import { CustomerProfilePicker } from "../customers/customer-profile-picker";
import type { CustomerRow } from "../customers/types/customer-row";

type OrderSource = { key: string; labelEn: string };

type Product = {
  product: { id: string; nameFi: string; nameEn: string };
  packages: Array<{ id: string; labelFi: string; volumeMl: number; priceCents: number }>;
};

/** Cents of an amount typed with a decimal comma or point, or null when it is not an amount. */
function typedCents(value: string): number | null {
  return /^\d+([.,]\d{1,2})?$/.test(value.trim()) ? Math.round(Number(value.trim().replace(",", ".")) * 100) : null;
}

export function ManualOrdersWorkspace({ products: initialProducts, loadInitialFromApi = false, canSaveProfile = false, canOverrideClosedDay = false, canReadOrders = false, canReadProducts = false, canRecordPayment = false, timezone = "Europe/Helsinki" }: { products: Product[]; loadInitialFromApi?: boolean; canSaveProfile?: boolean; /** Offers "Override closed day", chosen again for every order (#712). */ canOverrideClosedDay?: boolean; /** Without `orders.read` the form stays here after saving instead of opening Orders (#604 C8). */ canReadOrders?: boolean; /** Links the empty-catalog notice to Products only with `catalog.product.read`. */ canReadProducts?: boolean; /** A payment on a historical record needs `orders.payment.write` as well (#754). */ canRecordPayment?: boolean; /** The shop's, in which staff enter the handover of a historical record (#765). */ timezone?: string }) {
  const router = useRouter();
  const created = useSearchParams().get("created");
  /** One opened form records one historical order, whatever is edited between attempts (#766). */
  const [historicalKey] = useState(() => crypto.randomUUID());
  const lastSubmission = useRef<{ payload: string; key: string } | null>(null);
  // `null` until the client load succeeds; products passed from the server count as loaded.
  const [loadedProducts, setProducts] = useState<Product[] | null>(loadInitialFromApi ? null : initialProducts);
  const [productsError, setProductsError] = useState("");
  const [productsAttempt, setProductsAttempt] = useState(0);
  const products = useMemo(() => loadedProducts ?? [], [loadedProducts]);
  // Order entry needs a product to order, so it waits for a successful, non-empty load (#589).
  const productsState = productsError ? "failed" : loadedProducts === null ? "loading" : products.length === 0 ? "empty" : "ready";
  const [historical, setHistorical] = useState(false);
  const [message, setMessage] = useState(created ? `Manual order ${created} saved.` : "");
  const [mobileError, setMobileError] = useState("");
  const [dateError, setDateError] = useState("");
  const [handoverError, setHandoverError] = useState("");
  const [feeError, setFeeError] = useState("");
  const [paymentError, setPaymentError] = useState("");
  const [productId, setProductId] = useState(products[0]?.product.id ?? "");
  const [packageId, setPackageId] = useState(products[0]?.packages[0]?.id ?? "");
  const [quantity, setQuantity] = useState(1);
  const [fulfillmentMethod, setFulfillmentMethod] = useState<"PICKUP" | "DELIVERY">("PICKUP");
  const [fulfillmentDateInput, setFulfillmentDateInput] = useState("");
  /** `null` follows the fulfillment date until staff choose another day. */
  const [handoverDateInput, setHandoverDateInput] = useState<string | null>(null);
  const [handoverTime, setHandoverTime] = useState("");
  const [overrideClosedDay, setOverrideClosedDay] = useState(false);
  const [deliveryFeeStr, setDeliveryFeeStr] = useState("");

  const isPastDate = useMemo(() => {
    if (!fulfillmentDateInput) return false;
    const today = new Date().toISOString().slice(0, 10);
    return fulfillmentDateInput < today;
  }, [fulfillmentDateInput]);
  const [paymentEurosStr, setPaymentEurosStr] = useState<string | null>(null);
  const [mobileInput, setMobileInput] = useState("");
  const [emailInput, setEmailInput] = useState("");
  const [customer, setCustomer] = useState<CustomerRow | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [facebookProfile, setFacebookProfile] = useState("");
  const [streetAddress, setStreetAddress] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [saveProfile, setSaveProfile] = useState(false);
  const [locale, setLocale] = useState<"fi" | "en">("fi");
  const [cityInput, setCityInput] = useState("Pori");
  const [orderSource, setOrderSource] = useState("PHONE");
  const [completedStatus, setCompletedStatus] = useState<"PICKED_UP" | "DELIVERED">("PICKED_UP");
  const [paymentStatus, setPaymentStatus] = useState<"PAID" | "UNPAID">(canRecordPayment ? "PAID" : "UNPAID");
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [sources, setSources] = useState<OrderSource[]>(FALLBACK_ORDER_SOURCES);

  useEffect(() => {
    if (!loadInitialFromApi) return;
    let current = true;
    void getAdminQuery<Product[]>("/api/admin/products", "admin-products-options", "Unable to load products").then((result) => {
      if (!current) return;
      if (result.ok) {
        setProducts(result.data);
        setProductsError("");
      } else setProductsError(formatAdminQueryError(result, "Unable to load products"));
    });
    return () => { current = false; };
  }, [loadInitialFromApi, productsAttempt]);

  useEffect(() => {
    if (!productId && products[0]) {
      queueMicrotask(() => {
        setProductId(products[0].product.id);
        setPackageId(products[0].packages[0]?.id ?? "");
      });
    }
  }, [productId, products]);

  // Load order sources from settings API
  useEffect(() => {
    void getAdminOrderSources().then((rows) => { if (rows?.length) setSources(rows.filter((source) => source.active).map(({ key, labelEn }) => ({ key, labelEn }))); });
  }, []);

  const isFacebookSource = orderSource === "FACEBOOK";

  const selectedProduct = products.find((row) => row.product.id === productId);
  const selectedPackage = selectedProduct?.packages.find((item) => item.id === packageId);
  const calculatedSubtotal = (selectedPackage?.priceCents ?? 0) * quantity;

  const deliveryFeeCents = fulfillmentMethod === "PICKUP" ? 0 : deliveryFeeStr ? Math.round(Number(deliveryFeeStr) * 100) : 0;
  const calculatedTotalCents = calculatedSubtotal + deliveryFeeCents;

  function selectCustomer(profile: CustomerRow | null) {
    setSaveProfile(false);
    setMobileError("");
    setCustomer(profile);
    // A historical record keeps the contact details written on it; the chosen profile only links the order.
    if (historical) return;
    setDeliveryFeeStr("");
    setCustomerName(profile?.name ?? "");
    setMobileInput(profile?.mobile ?? "");
    setEmailInput(profile?.email ?? "");
    setFacebookProfile(profile?.facebookProfile ?? "");
    setStreetAddress(profile?.streetAddress ?? "");
    setPostalCode(profile?.postalCode ?? "");
    setCityInput(profile?.city ?? "");
    setLocale(profile?.preferredLanguage ?? "fi");
    if (!historical) setFulfillmentMethod(profile?.preferredFulfillmentMethod ?? "PICKUP");
  }

  function selectProduct(value: string) {
    setProductId(value);
    setPackageId(products.find((row) => row.product.id === value)?.packages[0]?.id ?? "");
  }

  function handleMobileBlur() {
    if (!mobileInput.trim()) return;
    try {
      setMobileInput(normalizeMobile(mobileInput));
      setMobileError("");
    } catch {
      /* Keep user input until submit */
    }
  }

  function handleEmailBlur() {
    if (!emailInput.trim()) return;
    setEmailInput(normalizeEmail(emailInput) ?? "");
  }

  /** The date, fee and payment rules differ between the modes, so their errors do not carry over. */
  function switchMode(toHistorical: boolean) {
    setHistorical(toHistorical);
    if (dateError || handoverError || feeError || paymentError) setMessage("");
    setDateError("");
    setHandoverError("");
    setFeeError("");
    setPaymentError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setMobileError("");
    setDateError("");
    setHandoverError("");
    setFeeError("");
    setPaymentError("");
    const values = new FormData(event.currentTarget);
    const formPaymentStatus = String(values.get("paymentStatus") ?? paymentStatus);
    // The total stands in only while the field is untouched; what staff typed is never replaced (#815).
    const paymentCents = paymentEurosStr === null ? calculatedTotalCents : typedCents(paymentEurosStr);

    let normalizedMobile: string | undefined = undefined;
    if (mobileInput.trim()) {
      try {
        normalizedMobile = normalizeMobile(mobileInput);
      } catch {
        if (orderSource !== "FACEBOOK") {
          setMobileError("Enter a valid mobile number (e.g. 040 123 4567 or +358401234567).");
          return setMessage("Invalid phone number format.");
        }
      }
    } else if (!emailInput.trim() && !facebookProfile.trim()) {
      setMobileError("Enter a valid mobile number (e.g. 040 123 4567 or +358401234567).");
      return setMessage("Provide a mobile phone, email, or Facebook profile.");
    }

    const handoverDate = handoverDateInput ?? fulfillmentDateInput;
    if (historical && fulfillmentDateInput > todayInTimezone(timezone)) {
      setDateError("Choose today or an earlier day.");
      return setMessage("Nothing was saved. Check the fulfillment date.");
    }
    if (historical && (!handoverDate || !handoverTime || instantInTimezone(handoverDate, handoverTime, timezone) > new Date())) {
      setHandoverError(!handoverDate || !handoverTime ? "Enter the day and time the customer received the order." : "The handover can't be in the future.");
      return setMessage("Nothing was saved. Check the handover time.");
    }
    if (historical && fulfillmentMethod === "DELIVERY" && !deliveryFeeStr) {
      setFeeError("Enter the fee of this delivery, or 0 for free delivery.");
      return setMessage("Nothing was saved. Check the delivery fee.");
    }
    if (historical && formPaymentStatus === "PAID" && (!paymentCents || paymentCents > calculatedTotalCents)) {
      setPaymentError(!paymentCents ? "Enter an amount above 0, for example 12,50. If nothing was received, choose Unpaid." : `The payment can't be more than the total of ${(calculatedTotalCents / 100).toFixed(2)} €.`);
      return setMessage("Nothing was saved. Check the payment received.");
    }

    const saveToProfile = !historical && canSaveProfile && saveProfile;
    const common = {
      productId: values.get("productId"),
      packageId: values.get("packageId"),
      quantity,
      fulfillmentDate: values.get("fulfillmentDate"),
      fulfillmentMethod,
      customerId: customer?.id,
      customerName: values.get("customerName"),
      mobile: normalizedMobile,
      email: normalizeEmail(emailInput) || undefined,
      facebookProfile: String(values.get("facebookProfile") ?? "").trim() || undefined,
      streetAddress: String(values.get("streetAddress") ?? "").trim() || undefined,
      postalCode: String(values.get("postalCode") ?? "").trim() || undefined,
      city: String(values.get("city") ?? "").trim() || (saveToProfile ? undefined : "Pori"),
      source: String(values.get("source") ?? orderSource),
      deliveryFeeCents: fulfillmentMethod === "PICKUP" ? 0 : deliveryFeeStr ? Math.round(Number(deliveryFeeStr) * 100) : undefined,

      ...(historical
        ? {
            completedStatus: values.get("completedStatus") ?? completedStatus,
            completedAt: instantInTimezone(handoverDate, handoverTime, timezone).toISOString(),
            reason: values.get("reason"),
            itemSubtotalCents: calculatedSubtotal,
            paymentAmountCents: formPaymentStatus === "PAID" ? paymentCents : undefined,
            paymentMethod: formPaymentStatus === "PAID" ? (values.get("paymentMethod") ?? paymentMethod) || undefined : undefined,
          }
        : { status: "NEW", allowDateOverride: canOverrideClosedDay && overrideClosedDay ? true : undefined, locale, expectedCustomerVersion: customer?.version, profileSaveIntent: saveToProfile ? "SAVE" : "ORDER_ONLY" }),
    };

    const payload = JSON.stringify(common);
    if (!lastSubmission.current || lastSubmission.current.payload !== payload) {
      lastSubmission.current = { payload, key: crypto.randomUUID() };
    }
    let response: Response;
    let body;
    try {
      response = await fetch(historical ? "/api/admin/orders/historical" : "/api/admin/orders/external", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...common, idempotencyKey: historical ? historicalKey : lastSubmission.current.key }),
      });
      body = await response.json();
    } catch {
      return setMessage("The connection failed, so the order may or may not be saved. Save again without changing anything: it will not be saved twice.");
    }
    if (!response.ok) {
      if (body.fieldErrors?.fulfillmentDate) setDateError(historical ? "Choose today or an earlier day." : "Choose a day that exists.");
      if (body.fieldErrors?.completedAt) setHandoverError("Enter a day and time that are not in the future.");
      if (body.details?.mobile || body.fieldErrors?.mobile) setMobileError("Enter a valid mobile number, for example 040 123 4567.");
      if (body.fieldErrors?.deliveryFeeCents) setFeeError("Enter the fee of this delivery, or 0 for free delivery.");
      if (body.fieldErrors?.paymentAmountCents) setPaymentError(body.code === "PAYMENT_EXCEEDS_TOTAL" ? "The payment can't be more than the order total." : "Enter an amount above 0.");
      const fieldDetails = body.fieldErrors ? ` (${Object.entries(body.fieldErrors).map(([k, v]) => `${k}: ${v}`).join(", ")})` : "";
      return setMessage(`${body.message ?? body.code ?? "Request failed"}${fieldDetails}`);
    }
    const createdId = body.data?.id ?? body.data?.order?.id;
    if (!canReadOrders) {
      // The page keys this form by `created`, so it starts empty with a notice naming the saved order.
      router.push(`/admin/manual-orders?created=${encodeURIComponent(body.data?.publicReference ?? body.data?.order?.publicReference ?? createdId ?? "")}`);
      return;
    }
    if (createdId && body.data?.customerId === null) {
      router.push(`/admin/orders/${encodeURIComponent(createdId)}`);
      return;
    }
    router.push(`/admin/orders${createdId ? `?created=${encodeURIComponent(createdId)}` : ""}`);
  }

  return (
    <section className="shell pb-28 md:pb-12">
      <AdminPageHeader
        eyebrow="ORDER INTAKE"
        title={historical ? "Record historical order" : "Create manual order"}
        description="Create a manual customer order or record a completed historical order."
        actions={canReadOrders ? (
          <Link className="btn btn-secondary" href="/admin/orders">
            ← Back to orders
          </Link>
        ) : undefined}
      />

      {productsState === "failed" && (
        <AdminNotice tone="error" live>
          {productsError}{" "}
          <button type="button" className="btn btn-secondary" onClick={() => setProductsAttempt((attempt) => attempt + 1)}>Retry</button>
        </AdminNotice>
      )}
      {productsState === "loading" && <AdminNotice live>Loading products…</AdminNotice>}
      {productsState === "empty" && (
        <AdminNotice tone="warning" live>
          No products are available. Add a product before creating an order.{" "}
          {canReadProducts && <Link className="btn btn-secondary" href="/admin/products">Open products</Link>}
        </AdminNotice>
      )}

      {message && (
        <AdminNotice tone={message.startsWith("Historical") || message.startsWith("Manual") ? "success" : "error"} live>
          {message}
        </AdminNotice>
      )}

      {/* Top Segmented Mode Switcher */}
      <div className="mt-4 flex rounded-xl border border-line bg-oat/50 p-1 max-w-md mx-auto shadow-xs">
        <button
          type="button"
          className={`flex-1 py-2 px-3 text-sm font-semibold rounded-lg transition-all flex items-center justify-center gap-2 ${
            !historical
              ? "bg-white text-forest shadow-sm border border-line/60"
              : "text-muted hover:text-ink"
          }`}
          onClick={() => {
            if (historical && customer) {
              // Historical mode never filled the profile's details, so drop the selection rather than pair it with the record's details.
              selectCustomer(null);
            }
            switchMode(false);
          }}
        >
          <span>🛒</span> New Order Intake
        </button>
        <button
          type="button"
          className={`flex-1 py-2 px-3 text-sm font-semibold rounded-lg transition-all flex items-center justify-center gap-2 ${
            historical
              ? "bg-white text-berry shadow-sm border border-line/60"
              : "text-muted hover:text-ink"
          }`}
          onClick={() => {
            if (!historical && customer) {
              // Profile details filled in for a new order must not become the historical record's details.
              selectCustomer(null);
            }
            switchMode(true);
          }}
        >
          <span>📜</span> Historical Record
        </button>
      </div>

      <form className="mt-6 space-y-5" onSubmit={submit}>
        <input type="hidden" name="fulfillmentMethod" value={fulfillmentMethod} />
        <input type="hidden" name="source" value={orderSource} />
        {historical && (
          <>
            <input type="hidden" name="completedStatus" value={completedStatus} />
            <input type="hidden" name="paymentStatus" value={paymentStatus} />
            <input type="hidden" name="paymentMethod" value={paymentMethod} />
          </>
        )}

        {/* CARD 01: Product & Quantity */}
        <div className="card p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-line/60 pb-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted flex items-center gap-2">
              <span className="text-base">📦</span> 01. Product &amp; Quantity
            </h3>
            <span className="text-xs font-bold text-forest bg-primary-soft/80 px-2.5 py-1 rounded-full border border-forest/20">
              Subtotal: {(calculatedSubtotal / 100).toFixed(2)} €
            </span>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <label className="field">
              <span>Product</span>
              <select name="productId" value={productId} onChange={(e) => selectProduct(e.target.value)} required>
                {products.map((row) => (
                  <option key={row.product.id} value={row.product.id}>
                    {bilingualName(row.product)}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span>Package &amp; unit price</span>
              <select name="packageId" value={packageId} onChange={(e) => setPackageId(e.target.value)} required>
                {(selectedProduct?.packages ?? []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.labelFi} · {(item.priceCents / 100).toFixed(2)} €
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span>Quantity</span>
              <input name="quantity" type="number" min="1" max="100" value={quantity} onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))} required />
            </label>
          </div>
        </div>

        {/* CARD 02: Fulfillment & Schedule */}
        <div className="card p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-line/60 pb-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted flex items-center gap-2">
              <span className="text-base">🚚</span> 02. Fulfillment &amp; Schedule
            </h3>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <span className="block text-xs font-bold uppercase tracking-wider text-muted mb-1.5">Fulfillment method</span>
              <div className="toggle-btn-group toggle-btn-group-2">
                <button
                  type="button"
                  className={`toggle-btn${fulfillmentMethod === "PICKUP" ? " selected" : ""}`}
                  onClick={() => {
                    setFulfillmentMethod("PICKUP");
                    setCompletedStatus("PICKED_UP");
                  }}
                >
                  🏪 Pickup
                </button>
                <button
                  type="button"
                  className={`toggle-btn${fulfillmentMethod === "DELIVERY" ? " selected" : ""}`}
                  onClick={() => {
                    setFulfillmentMethod("DELIVERY");
                    setCompletedStatus("DELIVERED");
                  }}
                >
                  🚚 Delivery
                </button>
              </div>
            </div>

            <div>
              <span className="block text-xs font-bold uppercase tracking-wider text-muted mb-1.5">
                Fulfillment date <span className="text-berry">*</span>
              </span>
              <input
                name="fulfillmentDate"
                type="date"
                max="9999-12-31"
                required
                aria-label="Fulfillment date"
                aria-invalid={Boolean(dateError)}
                aria-describedby={dateError ? "fulfillment-date-error" : undefined}
                value={fulfillmentDateInput}
                onChange={(e) => {
                  setFulfillmentDateInput(e.target.value);
                  setDateError("");
                  setHandoverError("");
                }}
                onClick={(e) => e.currentTarget.showPicker?.()}
                className="w-full"
              />
              {dateError && <small id="fulfillment-date-error" className="field-error-message">{dateError}</small>}
            </div>

            {historical && (
              <fieldset className="md:col-span-2" aria-describedby={handoverError ? "handover-error handover-help" : "handover-help"}>
                <legend className="block text-xs font-bold uppercase tracking-wider text-muted mb-1.5">
                  {fulfillmentMethod === "PICKUP" ? "Picked up at" : "Delivered at"} <span className="text-berry">*</span>
                </legend>
                <div className="grid gap-4 md:grid-cols-2">
                  <label className={`field ${handoverError ? "field-invalid" : ""}`}>
                    <span>Day</span>
                    <input name="handoverDate" type="date" max="9999-12-31" aria-required aria-invalid={Boolean(handoverError)} value={handoverDateInput ?? fulfillmentDateInput} onChange={(e) => { setHandoverDateInput(e.target.value); setHandoverError(""); }} />
                  </label>
                  <label className={`field ${handoverError ? "field-invalid" : ""}`}>
                    <span>Time</span>
                    <input name="handoverTime" type="time" aria-required aria-invalid={Boolean(handoverError)} value={handoverTime} onChange={(e) => { setHandoverTime(e.target.value); setHandoverError(""); }} />
                  </label>
                </div>
                {handoverError && <small id="handover-error" className="field-error-message">{handoverError}</small>}
                <p id="handover-help" className="pt-1 text-xs text-muted">When the customer received the order, in the shop&apos;s local time. The refund window is counted from it, and a payment entered here gets the same time.</p>
              </fieldset>
            )}

            {!historical && canOverrideClosedDay && (
              <div className="md:col-span-2">
                <label className="field-checkbox">
                  <input type="checkbox" checked={overrideClosedDay} onChange={(e) => setOverrideClosedDay(e.target.checked)} aria-describedby="override-closed-day-help" />
                  Override closed day
                </label>
                <p id="override-closed-day-help" className="pt-1 text-xs text-muted">Take this one order on a closed, unplanned or past day. The day stays closed to customers. It cannot override a sold-out day or a paused season or harvest.</p>
              </div>
            )}

            {!historical && <OrderDayNotice productId={productId} packageId={packageId} quantity={quantity} date={fulfillmentDateInput} override={canOverrideClosedDay && overrideClosedDay} canOverride={canOverrideClosedDay} />}

            {!historical && isPastDate && (
              <div className="md:col-span-2 rounded-xl border border-amber-300/80 bg-amber-50/90 p-3.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2.5 shadow-xs">
                <div className="flex items-center gap-2">
                  <span className="text-base">⚠️</span>
                  <span>
                    <strong>Selected date ({fulfillmentDateInput}) is in the past.</strong> If recording a completed past order, switch to Historical Record mode.
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary py-1 px-3 text-xs bg-white border-amber-300 text-amber-950 hover:bg-amber-100 font-bold"
                  onClick={() => setHistorical(true)}
                >
                  📜 Switch to Historical Mode
                </button>
              </div>
            )}

            {fulfillmentMethod === "DELIVERY" && (
              <label className={`field md:col-span-2 ${feeError ? "field-invalid" : ""}`}>
                <span>Delivery fee (€)</span>
                <input
                  name="deliveryFeeEuros"
                  type="number"
                  min="0"
                  step="0.01"
                  value={deliveryFeeStr}
                  onChange={(e) => {
                    setDeliveryFeeStr(e.target.value);
                    setFeeError("");
                  }}
                  aria-invalid={Boolean(feeError)}
                  aria-required={historical}
                  placeholder={historical ? "0 for free delivery" : "Leave blank until agreed"}
                />
                {feeError && <small className="field-error-message">{feeError}</small>}
              </label>
            )}
          </div>
        </div>

        {/* CARD 03: Customer Information */}
        <div className="card p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-line/60 pb-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted flex items-center gap-2">
              <span className="text-base">👤</span> 03. Customer Details
            </h3>
          </div>

          <div className="space-y-4">
            <div>
              <span className="block text-xs font-bold uppercase tracking-wider text-muted mb-1.5">Order source</span>
              <div className="toggle-btn-group toggle-btn-group-auto">
                {sources.map((src) => (
                  <button
                    key={src.key}
                    type="button"
                    className={`toggle-btn${orderSource === src.key ? " selected" : ""}`}
                    onClick={() => setOrderSource(src.key)}
                  >
                    {src.labelEn}
                  </button>
                ))}
              </div>
            </div>

            <CustomerProfilePicker onSelect={selectCustomer} />
            {customer && <p>Selected profile {customer.name} <button type="button" onClick={() => selectCustomer(null)}>Clear selection</button></p>}
            {historical && <p className="text-xs text-muted" data-testid="historical-profile-note">
              Choosing a profile links this record to it. Enter the contact details exactly as they appear on the record; they are not filled in from the profile.
            </p>}
            <div className="grid gap-4 md:grid-cols-2">
              <label className="field">
                <span>Customer name</span>
                <input name="customerName" value={customerName} onChange={(event) => setCustomerName(event.target.value)} required placeholder="Full customer name" />
              </label>

              <label className={`field ${mobileError ? "field-invalid" : ""}`}>
                <span>Mobile phone</span>
                <input
                  name="mobile"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  aria-invalid={Boolean(mobileError)}
                  value={mobileInput}
                  onChange={(e) => {
                    setMobileInput(e.target.value);
                    setMobileError("");
                  }}
                  onBlur={handleMobileBlur}
                  placeholder={isFacebookSource ? "Optional for Facebook orders (e.g. 040 123 4567)" : "+358 40 123 4567 or 040 123 4567"}
                />
                {mobileError && <small className="field-error-message">{mobileError}</small>}
              </label>

              <label className="field">
                <span>Email</span>
                <input name="email" type="email" value={emailInput} onChange={(e) => setEmailInput(e.target.value)} onBlur={handleEmailBlur} placeholder="customer@example.com" />
              </label>

              <label className="field">
                <span>Facebook profile / handle</span>
                <input name="facebookProfile" value={facebookProfile} onChange={(event) => setFacebookProfile(event.target.value)} required={isFacebookSource} placeholder={isFacebookSource ? "Required for Facebook orders" : "Optional profile URL or name"} />
              </label>
            </div>

            {!historical && <>
              <label className="field">
                <span>Order language</span>
                <select value={locale} onChange={(event) => setLocale(event.target.value === "en" ? "en" : "fi")}>
                  <option value="fi">Finnish</option>
                  <option value="en">English</option>
                </select>
              </label>
              {canSaveProfile && <label className="field-checkbox">
                <input type="checkbox" checked={saveProfile} onChange={(event) => setSaveProfile(event.target.checked)} />
                Save these details to the customer profile
              </label>}
            </>}
            {/* Customer Address Fieldset */}
            {!historical && fulfillmentMethod === "PICKUP" ? (
              <p className="pt-2 text-xs text-muted" data-testid="pickup-address-note">
                Pickup orders don&apos;t use an address. No address is stored on this order or saved to the customer profile. Choose Delivery to enter one.
              </p>
            ) : <div className="pt-2">
              <CustomerAddressFields
                fulfillmentMethod={fulfillmentMethod}
                streetAddress={streetAddress}
                onStreetAddressChange={setStreetAddress}
                postalCode={postalCode}
                onPostalCodeChange={setPostalCode}
                city={cityInput}
                onCityChange={setCityInput}
                showFieldsetWrapper
                legend="Address for this order"
                locale="en"
              />
            </div>}
          </div>
        </div>

        {/* CARD 04: Historical Settlement (Historical Mode Only) */}
        {historical && (
          <div className="card p-5 space-y-4 border-l-4 border-berry bg-berry-soft/20">
            <div className="flex items-center justify-between border-b border-line/60 pb-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-berry flex items-center gap-2">
                <span className="text-base">💳</span> 04. Historical Past Settlement
              </h3>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <span className="block text-xs font-bold uppercase tracking-wider text-muted mb-1.5">Completed status</span>
                <div className="toggle-btn-group toggle-btn-group-2">
                  <button
                    type="button"
                    className={`toggle-btn${completedStatus === "PICKED_UP" ? " selected" : ""}`}
                    onClick={() => {
                      setCompletedStatus("PICKED_UP");
                      setFulfillmentMethod("PICKUP");
                    }}
                  >
                    Picked up (Pickup)
                  </button>
                  <button
                    type="button"
                    className={`toggle-btn${completedStatus === "DELIVERED" ? " selected" : ""}`}
                    onClick={() => {
                      setCompletedStatus("DELIVERED");
                      setFulfillmentMethod("DELIVERY");
                    }}
                  >
                    Delivered (Delivery)
                  </button>
                </div>
              </div>

              <div>
                <span className="block text-xs font-bold uppercase tracking-wider text-muted mb-1.5">Payment status</span>
                <div className="toggle-btn-group toggle-btn-group-2">
                  <button
                    type="button"
                    className={`toggle-btn${paymentStatus === "PAID" ? " selected" : ""}`}
                    disabled={!canRecordPayment}
                    aria-describedby={canRecordPayment ? undefined : "historical-payment-locked"}
                    onClick={() => setPaymentStatus("PAID")}
                  >
                    Paid
                  </button>
                  <button
                    type="button"
                    className={`toggle-btn toggle-btn-danger${paymentStatus === "UNPAID" ? " selected" : ""}`}
                    onClick={() => setPaymentStatus("UNPAID")}
                  >
                    Unpaid
                  </button>
                </div>
                {!canRecordPayment && <small id="historical-payment-locked" className="muted">You can record the order. Adding its payment needs the {permissionLabel("orders.payment.write")} permission.</small>}
              </div>

              {paymentStatus === "PAID" && (
                <>
                  <label className={`field ${paymentError ? "field-invalid" : ""}`}>
                    <span>Payment received (€)</span>
                    <input
                      name="paymentEuros"
                      type="text"
                      inputMode="decimal"
                      aria-invalid={Boolean(paymentError)}
                       value={paymentEurosStr ?? (calculatedTotalCents / 100).toFixed(2)}
                       onChange={(e) => {
                         setPaymentEurosStr(e.target.value);
                         setPaymentError("");
                       }}
                      placeholder={(calculatedTotalCents / 100).toFixed(2)}
                    />
                    {paymentError && <small className="field-error-message">{paymentError}</small>}
                    <small className="muted">Calculated total: {(calculatedTotalCents / 100).toFixed(2)} €</small>
                  </label>

                  <div>
                    <span className="block text-xs font-bold uppercase tracking-wider text-muted mb-1.5">Payment method</span>
                    <div className="toggle-btn-group toggle-btn-group-auto">
                      {[
                        { key: "CASH", label: "Cash" },
                        { key: "MOBILEPAY", label: "MobilePay" },
                        { key: "CARD", label: "Card" },
                        { key: "BANK_TRANSFER", label: "Bank transfer" },
                        { key: "OTHER", label: "Other" },
                      ].map((pm) => (
                        <button
                          key={pm.key}
                          type="button"
                          className={`toggle-btn${paymentMethod === pm.key ? " selected" : ""}`}
                          onClick={() => setPaymentMethod(pm.key)}
                        >
                          {pm.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              <label className="field md:col-span-2">
                <span>Reason / evidence note</span>
                <input name="reason" required minLength={2} placeholder="Historical order record details..." />
              </label>
            </div>
          </div>
        )}

        {/* Desktop Buttons */}
        <div className="hidden md:flex justify-end gap-3 pt-2">
          <button className="btn btn-secondary" type="button" onClick={() => router.back()}>
            Cancel
          </button>
          <button className="btn" type="submit" disabled={productsState !== "ready"}>
            {historical ? "Record historical order" : "Create manual order"}
          </button>
        </div>

        {/* Mobile Sticky Footer */}
        <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-line bg-paper/95 backdrop-blur-md p-3.5 shadow-lg md:hidden">
          <div className="flex items-center justify-between gap-3 shell">
            <div>
              <p className="text-[11px] text-muted uppercase font-bold tracking-wider">Total amount</p>
              <p className="text-lg font-bold text-ink">{(calculatedTotalCents / 100).toFixed(2)} €</p>
            </div>
            <button className="btn text-sm py-2 px-5 min-h-[44px]" type="submit" disabled={productsState !== "ready"}>
              {historical ? "Record Order" : "Create Order"}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
