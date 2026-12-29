"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { useRouter, useSearchParams } from "next/navigation";
import { normalizeEmail, normalizeMobile } from "@/domain/order-input";
import { isClosedOrderStatus } from "@/domain/order-transitions";
import { CustomerAddressFields } from "@/app/customer-address-fields";
import { FALLBACK_ORDER_SOURCES, getAdminOrderSources } from "../../../shared/reference-data-cache";
import { canChangeDeliveryFee, DELIVERY_FEE_LOCKED_REASON, ITEM_PRICE_LOCKED_REASON, mustKeepDeliveryFee, pickupLockedReason } from "../../detail/order-detail-capabilities";
import { readAdminResponse } from "@/app/admin/shared/admin-response";
import { AdminNotice } from "@/app/admin/presentation";
import { AdminButton } from "@/app/admin/ui/admin-controls";

export type Product = {
  product: { id: string; nameFi: string; nameEn: string };
  packages: Array<{ id: string; productId: string; labelFi: string; labelEn: string; volumeMl: number; priceCents: number; active: boolean }>;
};

export type AvailabilityItem = {
  availability: {
    id: string;
    productId: string;
    businessDate: string;
    capacityMl: number;
    reservedMl: number;
    acceptsOrders: boolean;
    manualSoldOut: boolean;
  };
  product: { id: string; nameFi: string; nameEn: string };
};

/** Where a move may go; the server enforces the same rule (#483, #760). */
export type OrderMoveScope = { kind: "WINDOW"; nameFi: string; startDate: string; endDate: string } | { kind: "LEGACY" } | null;

/** A pause that stops more litres on this order, on the product and dates it covers (#880). */
export type PausedHarvest = { productId: string; startDate: string; endDate: string; reason: "ASSIGNMENT_NOT_ACTIVE" | "SEASON_NOT_ACTIVE"; archived: boolean };

export type Order = {
  id: string;
  version: number;
  productId: string;
  packageId: string;
  quantity: number;
  volumeMl: number;
  fulfillmentDate: string;
  fulfillmentMethod: "PICKUP" | "DELIVERY";
  orderSource?: string;
  facebookProfile?: string | null;
  customerName: string;
  mobile: string | null;
  email: string | null;
  streetAddress: string | null;
  postalCode: string | null;
  city: string | null;
  itemSubtotalCents: number;
  deliveryFeeCents: number | null;
  status: string;
  historicalEntry?: boolean;
};

/**
 * Dates the picker offers (#688): from the shop's today (or the order's own earlier date, so an unchanged past date
 * stays valid) to the end of the order's harvest window when it has one. No 7-day cap; the server decides.
 */
export function orderDateBounds(shopToday: string, initialDate: string, moveScope: OrderMoveScope): { min: string; max?: string } {
  const earliest = initialDate < shopToday ? initialDate : shopToday;
  if (moveScope?.kind !== "WINDOW") return { min: earliest };
  return { min: moveScope.startDate > earliest ? moveScope.startDate : earliest, max: moveScope.endDate };
}

/** Only a changed date is checked, so detail edits always save; a new date must not be in the past or outside the window. */
export function fulfillmentDateError(date: string, initialDate: string, shopToday: string, moveScope: OrderMoveScope): string | null {
  if (date === initialDate) return null;
  if (date < shopToday) return `Fulfillment date must be ${shopToday} or later.`;
  if (moveScope?.kind === "WINDOW" && (date < moveScope.startDate || date > moveScope.endDate)) {
    return `Fulfillment date must be inside this order's harvest window (${moveScope.startDate} – ${moveScope.endDate}).`;
  }
  return null;
}

export function OrderEditForm({
  initial,
  products,
  hasRecordedPayment = false,
  canOverrideDeliveryFee = false,
  canChangeItemPrice = false,
  moveScope = null,
  pausedHarvests = [],
  shopToday,
  onLoadLatest,
}: {
  initial: Order;
  products: Product[];
  availabilityList?: AvailabilityItem[];
  hasRecordedPayment?: boolean;
  canOverrideDeliveryFee?: boolean;
  /** Without `orders.pricing` the agreed price can only stay as it is or return to the catalog price (#603). */
  canChangeItemPrice?: boolean;
  moveScope?: OrderMoveScope;
  pausedHarvests?: PausedHarvest[];
  shopToday: string;
  /** Replaces this form with the saved order; rejects when it did not load. */
  onLoadLatest?: () => Promise<void>;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const fromParam = searchParams.get("from");

  const isHistorical = Boolean(initial.historicalEntry);
  const windowScope = moveScope?.kind === "WINDOW" ? moveScope : null;
  const dateBounds = orderDateBounds(shopToday, initial.fulfillmentDate, moveScope);

  const [form, setForm] = useState({
    ...initial,
    mobile: initial.mobile ?? "",
    orderSource: initial.orderSource ?? "WEBSITE",
    facebookProfile: initial.facebookProfile ?? "",
    email: initial.email ?? "",
    streetAddress: initial.streetAddress ?? "",
    postalCode: initial.postalCode ?? "",
    city: initial.city && initial.city.trim() ? initial.city : "Pori",
    agreedItemSubtotal: (initial.itemSubtotalCents / 100).toFixed(2),
    // A pickup order's 0 is not a delivery fee, so switching to delivery starts with a pending fee.
    deliveryFee: initial.fulfillmentMethod === "PICKUP" || initial.deliveryFeeCents === null ? "" : (initial.deliveryFeeCents / 100).toFixed(2),
    adjustmentReason: "",
  });

  const [overridePrice, setOverridePrice] = useState(() => {
    const pkg = products
      .find((item) => item.product.id === initial.productId)
      ?.packages.find((item) => item.id === initial.packageId);
    return pkg ? initial.itemSubtotalCents !== pkg.priceCents * initial.quantity : false;
  });

  /** Why the last save was refused. `attempt` makes a repeated reason show and announce itself again (#884). */
  const [refusal, setRefusal] = useState({ message: "", attempt: 0, stale: false });
  const refusalRef = useRef<HTMLDivElement>(null);
  /** The server refused these values; the next edit clears it. */
  const [notSaved, setNotSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sources, setSources] = useState(FALLBACK_ORDER_SOURCES);

  // Normalise legacy source keys that existed before the settings API
  const normalisedSource = form.orderSource === "MANUAL" ? "PHONE" : form.orderSource === "FACEBOOK_MESSAGE" ? "FACEBOOK" : form.orderSource;

  // Load order sources from settings API
  useEffect(() => {
    void getAdminOrderSources().then((rows) => {
      if (rows && rows.length > 0) {
        setSources(rows.filter((source) => source.active).map(({ key, labelEn }) => ({ key, labelEn })));
      }
    });
  }, []);

  // The notice focuses itself, but focus can leave it under the sticky header or the mobile save bar.
  useEffect(() => { refusalRef.current?.scrollIntoView({ block: "center" }); }, [refusal]);

  const currentProduct = products.find((item) => item.product.id === form.productId);
  const packages = useMemo(() => currentProduct?.packages.filter((item) => item.active || item.id === initial.packageId) ?? [], [currentProduct, initial.packageId]);
  const selectedPackage = packages.find((item) => item.id === form.packageId) ?? packages[0];
  const standardCents = (selectedPackage?.priceCents ?? initial.itemSubtotalCents) * Number(form.quantity || 1);

  // An unchanged item keeps the litres and price it was sold with, whatever the catalog says now (#713).
  const itemChanged = form.productId !== initial.productId || form.packageId !== initial.packageId || Number(form.quantity) !== initial.quantity;
  const priceNeedsReason = itemChanged || Math.round(Number(form.agreedItemSubtotal) * 100) !== initial.itemSubtotalCents;
  const volumeDelta = !itemChanged ? 0 :
    (selectedPackage?.volumeMl ?? initial.volumeMl / Math.max(1, initial.quantity ?? 1)) * Number(form.quantity || 1) - initial.volumeMl;

  const pause = pausedHarvests.find((harvest) => harvest.productId === form.productId && harvest.startDate <= form.fulfillmentDate && form.fulfillmentDate <= harvest.endDate);
  const pausedLevel = pause && (pause.reason === "SEASON_NOT_ACTIVE" ? "season" : "harvest");
  const pauseBlocksLitres = Boolean(pause) && volumeDelta > 0;

  function editForm(change: (old: typeof form) => typeof form) {
    setNotSaved(false);
    setForm(change);
  }

  function refuse(message: string, stale = false) {
    setSaving(false);
    setRefusal((old) => ({ message, attempt: old.attempt + 1, stale }));
  }

  async function loadLatest() {
    try { await onLoadLatest?.(); }
    catch { refuse("The latest version did not load. Your changes are still here. Check your connection and try again.", true); }
  }

  function handleProductChange(nextProductId: string) {
    const nextProd = products.find((item) => item.product.id === nextProductId);
    const nextPkg = nextProd?.packages.find((item) => item.active);
    const nextPkgId = nextPkg?.id ?? "";
    const nextStandard = (nextPkg?.priceCents ?? 0) * Number(form.quantity || 1);

    editForm((old) => ({
      ...old,
      productId: nextProductId,
      packageId: nextPkgId,
      agreedItemSubtotal: !overridePrice ? (nextStandard / 100).toFixed(2) : old.agreedItemSubtotal,
      adjustmentReason: !overridePrice ? "" : old.adjustmentReason,
    }));
  }

  function handlePackageChange(nextPackageId: string) {
    const nextPkg = packages.find((item) => item.id === nextPackageId);
    const nextStandard = (nextPkg?.priceCents ?? 0) * Number(form.quantity || 1);

    editForm((old) => ({
      ...old,
      packageId: nextPackageId,
      agreedItemSubtotal: !overridePrice ? (nextStandard / 100).toFixed(2) : old.agreedItemSubtotal,
      adjustmentReason: !overridePrice ? "" : old.adjustmentReason,
    }));
  }

  function handleQuantityChange(nextQtyStr: string) {
    const qtyNum = Number(nextQtyStr || 1);
    const nextStandard = (selectedPackage?.priceCents ?? 0) * qtyNum;

    editForm((old) => ({
      ...old,
      quantity: qtyNum,
      agreedItemSubtotal: !overridePrice ? (nextStandard / 100).toFixed(2) : old.agreedItemSubtotal,
      adjustmentReason: !overridePrice ? "" : old.adjustmentReason,
    }));
  }

  // Leaving a field only rewrites its format, so it is not an edit.
  function handleMobileBlur() {
    if (!form.mobile.trim()) return;
    try {
      const normalized = normalizeMobile(form.mobile);
      setForm((old) => ({ ...old, mobile: normalized }));
    } catch {
      /* Keep user input if unparseable until submit */
    }
  }

  function handleEmailBlur() {
    if (!form.email.trim()) return;
    const normalized = normalizeEmail(form.email);
    setForm((old) => ({ ...old, email: normalized ?? "" }));
  }

  function handleOverrideToggle(checked: boolean) {
    setOverridePrice(checked);
    setNotSaved(false);
    if (!checked) {
      setForm((old) => ({
        ...old,
        agreedItemSubtotal: (standardCents / 100).toFixed(2),
        adjustmentReason: "",
      }));
    }
  }

  function update(key: string, value: string) {
    editForm((old) => ({ ...old, [key]: value }));
  }

  function handleCancel() {
    if (fromParam) {
      router.push(fromParam);
    } else {
      router.back();
    }
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setRefusal((old) => ({ ...old, message: "" }));

    if (form.fulfillmentMethod === "DELIVERY" && (!form.streetAddress || form.streetAddress.trim().length < 2)) {
      return refuse("Street address is required for Delivery orders.");
    }

    const dateError = isHistorical ? null : fulfillmentDateError(form.fulfillmentDate, initial.fulfillmentDate, shopToday, moveScope);
    if (dateError) return refuse(dateError);

    let normalizedMobile: string | null = null;
    if (form.mobile.trim()) {
      try {
        normalizedMobile = normalizeMobile(form.mobile);
      } catch {
        return refuse("Enter a valid phone number.");
      }
    }

    const response = await fetch(`/api/admin/orders/${form.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        expectedVersion: form.version,
        productId: form.productId,
        packageId: form.packageId,
        quantity: Number(form.quantity),
        fulfillmentDate: form.fulfillmentDate,
        fulfillmentMethod: form.fulfillmentMethod,
        orderSource: form.orderSource,
        facebookProfile: form.facebookProfile.trim() || null,
        customerName: form.customerName,
        mobile: normalizedMobile,
        email: normalizeEmail(form.email),
        streetAddress: form.streetAddress || null,
        postalCode: form.postalCode || null,
        city: form.city || "Pori",
        deliveryFeeCents: form.fulfillmentMethod === "PICKUP" ? 0 : form.deliveryFee === "" ? null : Math.round(Number(form.deliveryFee) * 100),
        agreedItemSubtotalCents: Math.round(Number(form.agreedItemSubtotal) * 100),
        adjustmentReason: overridePrice ? form.adjustmentReason : undefined,
      }),
    });

    const body = await readAdminResponse(response);
    if (!response.ok) {
      setNotSaved(true);
      if (body.code === "STALE_VERSION") return refuse("Someone else changed this order, so your changes were not saved. If you load the latest version, your unsaved changes will be lost.", true);
      return refuse(body.message ?? body.code ?? "Could not save order");
    }
    setSaving(false);

    // Navigate back to exact previous location (Order Queue, Quick View, or Order Detail)
    if (fromParam) {
      const sep = fromParam.includes("?") ? "&" : "?";
      router.push(`${fromParam}${sep}updated=1`);
    } else {
      router.push(`/admin/orders/${form.id}?updated=1`);
    }
    router.refresh();
  }

  const isClosedOrder = isClosedOrderStatus(initial.status);
  const feeEditable = canChangeDeliveryFee(initial, hasRecordedPayment, canOverrideDeliveryFee);
  const pickupLocked = isClosedOrder ? null : pickupLockedReason(initial, hasRecordedPayment, canOverrideDeliveryFee);

  return (
    <form className="space-y-5 pb-28 md:pb-10" onSubmit={save}>
      {refusal.message && (
        <div key={refusal.attempt} ref={refusalRef}>
          <AdminNotice tone="error" live>{refusal.message}</AdminNotice>
          {refusal.stale && onLoadLatest && <AdminButton className="mt-2" onClick={() => void loadLatest()}>Load the latest version</AdminButton>}
        </div>
      )}

      {isClosedOrder ? (
        <div className="card p-4 bg-purple-500/10 border-2 border-purple-500/40 rounded-xl flex flex-col gap-1 text-xs shadow-xs">
          <strong className="font-bold uppercase tracking-wider text-purple-900 flex items-center gap-1.5">
            🔒 COMPLETED ORDER NOTICE
          </strong>
          <p className="text-purple-950 font-medium leading-relaxed">
            This order is completed (<strong>{initial.status}</strong>). Core items, quantities, date, method, and pricing are locked to protect financial ledgers. You can update <strong>Order Source</strong>, <strong>Facebook Profile</strong>, and <strong>Customer Contact Info</strong> below.
          </p>
        </div>
      ) : (
        /* REAL-TIME PRE-FLIGHT CAPACITY GUARD BANNER */
        <div role="group" aria-label="Capacity check" className="card p-4 bg-surface-muted/60 border-2 border-primary/40 rounded-xl flex flex-col gap-2 shadow-xs">
          <div className="flex items-center justify-between">
            <strong className="text-xs font-bold uppercase tracking-wider text-primary flex items-center gap-1.5">
              ⚡ REAL-TIME PRE-FLIGHT CAPACITY GUARD
            </strong>
            {pausedLevel ? (
              <span className="text-[11px] font-mono font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded border border-amber-300">
                {pausedLevel === "season" ? "Season paused" : "Harvest paused"}
              </span>
            ) : notSaved ? (
              <span className="text-[11px] font-mono font-bold text-red-800 bg-red-100 px-2 py-0.5 rounded border border-red-300">
                Not saved
              </span>
            ) : (
              <span className="text-[11px] font-mono font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded border border-emerald-300">
                Capacity OK ✓
              </span>
            )}
          </div>

          <p className="text-xs font-medium text-ink leading-relaxed">
            {pauseBlocksLitres ? (
              <>
                <strong>Litres cannot be added</strong> while the {pausedLevel} is {pause?.archived ? "archived and paused" : "paused"}. This change adds {(volumeDelta / 1000).toFixed(1)} L.
              </>
            ) : form.fulfillmentDate !== initial.fulfillmentDate ? (
              <>
                Releasing <strong>{(initial.volumeMl / 1000).toFixed(1)} L</strong> on <strong>{initial.fulfillmentDate}</strong> → Reserving <strong>{((initial.volumeMl + volumeDelta) / 1000).toFixed(1)} L</strong> on <strong>{form.fulfillmentDate}</strong>.
              </>
            ) : volumeDelta === 0 ? (
              "No volume capacity change required for this order."
            ) : volumeDelta > 0 ? (
              <>
                Reserving <strong>+{(volumeDelta / 1000).toFixed(1)} L</strong> additional capacity on <strong>{form.fulfillmentDate}</strong> (Total: {((initial.volumeMl + volumeDelta) / 1000).toFixed(1)} L).
              </>
            ) : (
              <>
                Releasing <strong>{(-volumeDelta / 1000).toFixed(1)} L</strong> capacity on <strong>{form.fulfillmentDate}</strong> (Total: {((initial.volumeMl + volumeDelta) / 1000).toFixed(1)} L).
              </>
            )}
          </p>

          <p className="text-xs text-ink" role="status">
            {pausedLevel && (pause?.archived
              ? `The ${pausedLevel} on this date was archived while paused. You can keep or lower the litres, not add more.`
              : `The ${pausedLevel} is paused on this date. You can keep or lower the litres, or resume the ${pausedLevel} to add more.`)}
          </p>

          <small className="muted text-[11px]">
            🔒 Atomic capacity reservation will be verified strictly when you save.
          </small>
        </div>
      )}

      {/* CARD 01: Product & Pricing */}
      <div className="card p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-line/60 pb-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted flex items-center gap-2">
            <span className="text-base">📦</span> 01. Item Selection &amp; Pricing
            {isClosedOrder && <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded border border-amber-300">Locked</span>}
          </h3>
          <span className="text-xs font-bold text-forest bg-primary-soft/80 px-2.5 py-1 rounded-full border border-forest/20">
            Current Agreed: {form.agreedItemSubtotal} €
          </span>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <label className="field">
            <span>Product</span>
            <select value={form.productId} onChange={(e) => handleProductChange(e.target.value)} disabled={isClosedOrder || Boolean(windowScope)} required>
              {products
                .filter((item) => item.product.id === initial.productId || item.packages.some((pkg) => pkg.active))
                .map((item) => (
                  <option key={item.product.id} value={item.product.id}>
                    {item.product.nameFi} / {item.product.nameEn}
                  </option>
                ))}
            </select>
          </label>

          <label className="field">
            <span>Package variant</span>
            <select value={form.packageId} onChange={(e) => handlePackageChange(e.target.value)} disabled={isClosedOrder} required>
              {packages.map((pkg) => (
                <option key={pkg.id} value={pkg.id}>
                  {pkg.labelFi} · {(pkg.volumeMl / 1000).toFixed(0)} L · {(pkg.priceCents / 100).toFixed(2)} €{pkg.active ? "" : " (inactive)"}
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>Quantity</span>
            <input type="number" min="1" max="100" value={form.quantity} onChange={(e) => handleQuantityChange(e.target.value)} disabled={isClosedOrder} required />
          </label>
        </div>

        <div className="pt-2 grid gap-4 md:grid-cols-2">
          <div className="field">
            <label className="checkbox-field">
              <span>Override catalog price</span>
              <input type="checkbox" checked={overridePrice} onChange={(e) => handleOverrideToggle(e.target.checked)} disabled={isClosedOrder || (!canChangeItemPrice && !overridePrice)} />
            </label>
            <small className="muted">Catalog standard total: {(standardCents / 100).toFixed(2)} €</small>
            {!canChangeItemPrice && <small className="muted">{ITEM_PRICE_LOCKED_REASON}</small>}
          </div>

          <label className="field">
            <span>Agreed items price (€)</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={form.agreedItemSubtotal}
              onChange={(e) => update("agreedItemSubtotal", e.target.value)}
              disabled={!overridePrice || isClosedOrder || !canChangeItemPrice}
              required
            />
          </label>

          {overridePrice && (
            <label className="field md:col-span-2">
              <span>Adjustment reason</span>
              <input
                value={form.adjustmentReason}
                onChange={(e) => update("adjustmentReason", e.target.value)}
                minLength={2}
                disabled={isClosedOrder}
                required={!isClosedOrder && priceNeedsReason}
                placeholder="Discount, customer-provided container…"
              />
            </label>
          )}
        </div>
      </div>

      {/* CARD 02: Fulfillment & Schedule */}
      <div className="card p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-line/60 pb-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted flex items-center gap-2">
            <span className="text-base">🚚</span> 02. Fulfillment &amp; Schedule
            {isClosedOrder && <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded border border-amber-300">Locked</span>}
          </h3>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <span className="block text-xs font-bold uppercase tracking-wider text-muted mb-1.5">Fulfillment method</span>
            <div className="toggle-btn-group toggle-btn-group-2">
              <button
                type="button"
                className={`toggle-btn${form.fulfillmentMethod === "PICKUP" ? " selected" : ""}`}
                disabled={isClosedOrder || pickupLocked !== null}
                aria-describedby={pickupLocked ? "pickup-locked" : undefined}
                onClick={() => update("fulfillmentMethod", "PICKUP")}
              >
                🏪 Pickup
              </button>
              <button
                type="button"
                className={`toggle-btn${form.fulfillmentMethod === "DELIVERY" ? " selected" : ""}`}
                disabled={isClosedOrder}
                onClick={() => update("fulfillmentMethod", "DELIVERY")}
              >
                🚚 Delivery
              </button>
            </div>
            {pickupLocked && <small id="pickup-locked" className="muted">{pickupLocked}</small>}
          </div>

          <div>
            <span className="block text-xs font-bold uppercase tracking-wider text-muted mb-1.5">
              Fulfillment date <span className="text-berry">*</span>
            </span>
            <input
              type="date"
              value={form.fulfillmentDate}
              min={!isHistorical && !isClosedOrder ? dateBounds.min : undefined}
              max={!isHistorical && !isClosedOrder ? dateBounds.max : undefined}
              disabled={isClosedOrder}
              onChange={(e) => update("fulfillmentDate", e.target.value)}
              onClick={(e) => {
                if (!isClosedOrder) e.currentTarget.showPicker?.();
              }}
              className="w-full"
              required
            />
            {!isHistorical && !isClosedOrder && (
              <small className="muted">
                {dateBounds.max ? <>Allowed dates: {dateBounds.min} to {dateBounds.max}</> : <>Allowed dates: from {dateBounds.min}</>}
              </small>
            )}
            {!isHistorical && !isClosedOrder && windowScope && (
              <small className="muted block">
                This order stays in its harvest window {windowScope.nameFi} ({windowScope.startDate} – {windowScope.endDate}). To change the berry or window, cancel it and create a new order.
              </small>
            )}
            {!isHistorical && !isClosedOrder && moveScope?.kind === "LEGACY" && (
              <small className="muted block">
                This order is from before seasons. It can move only to a date that still has its own capacity.
              </small>
            )}
          </div>

          {form.fulfillmentMethod === "DELIVERY" && (
            <label className="field md:col-span-2">
              <span>Delivery fee (€)</span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.deliveryFee}
                disabled={isClosedOrder}
                readOnly={!feeEditable}
                required={mustKeepDeliveryFee(initial)}
                aria-describedby={feeEditable ? undefined : "delivery-fee-locked"}
                onChange={(e) => update("deliveryFee", e.target.value)}
                placeholder="To be agreed"
              />
              {!feeEditable && <small id="delivery-fee-locked" className="muted">{DELIVERY_FEE_LOCKED_REASON}</small>}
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
                  className={`toggle-btn${normalisedSource === src.key ? " selected" : ""}`}
                  onClick={() => update("orderSource", src.key)}
                >
                  {src.labelEn}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <label className="field">
              <span>Customer name</span>
              <input value={form.customerName} onChange={(e) => update("customerName", e.target.value)} required />
            </label>

            <label className="field">
              <span>Mobile phone</span>
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={form.mobile}
                onChange={(e) => update("mobile", e.target.value)}
                onBlur={handleMobileBlur}
                required={!(normalisedSource === "FACEBOOK")}
                placeholder={(normalisedSource === "FACEBOOK") ? "Optional for Facebook orders (e.g. 040 123 4567)" : "+358 40 123 4567 or 040 123 4567"}
              />
            </label>

            <label className="field">
              <span>Email</span>
              <input
                type="email"
                value={form.email}
                onChange={(e) => update("email", e.target.value)}
                onBlur={handleEmailBlur}
                placeholder="customer@example.com"
              />
            </label>

            <label className="field">
              <span>Facebook profile / handle</span>
              <input
                value={form.facebookProfile}
                onChange={(e) => update("facebookProfile", e.target.value)}
                required={(normalisedSource === "FACEBOOK")}
                placeholder="e.g. facebook.com/username or Facebook Name"
              />
            </label>
          </div>

          {/* Customer Address Fieldset */}
          <div className="pt-2">
            <CustomerAddressFields
              fulfillmentMethod={form.fulfillmentMethod}
              streetAddress={form.streetAddress}
              postalCode={form.postalCode}
              city={form.city}
              onStreetAddressChange={(val) => update("streetAddress", val)}
              onPostalCodeChange={(val) => update("postalCode", val)}
              onCityChange={(val) => update("city", val)}
              locale="en"
            />
          </div>
        </div>
      </div>

      {/* Desktop Profile Actions */}
      <div className="hidden md:flex justify-end gap-3 pt-2">
        <button className="btn btn-secondary" type="button" onClick={handleCancel}>
          Cancel
        </button>
        <button className="btn" type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save order"}
        </button>
      </div>

      {/* Mobile Sticky Footer */}
      <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-line bg-paper/95 backdrop-blur-md p-3.5 shadow-lg md:hidden">
        <div className="flex items-center justify-between gap-3 shell">
          <div>
            <p className="text-[11px] text-muted uppercase font-bold tracking-wider font-mono">Order #{form.id.slice(0, 8)}</p>
            <p className="text-base font-bold text-ink">{form.agreedItemSubtotal} €</p>
          </div>
          <button className="btn text-sm py-2 px-5 min-h-[44px]" type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save Order"}
          </button>
        </div>
      </div>
    </form>
  );
}
