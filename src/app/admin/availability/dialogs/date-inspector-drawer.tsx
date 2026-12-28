"use client";

import Link from "next/link";
import { LockKeyhole, MapPin, Minus, Pencil, Plus, Truck, UnlockKeyhole, X } from "lucide-react";
import { AdminNotice, AdminStatusBadge, formatAdminMoney, useAdminDialogFocus } from "../../presentation";
import { formatStorefrontDate } from "@/lib/format";
import { bilingualName, litres } from "../../seasons/season-model";

/** Identity and price are null without `orders.read`; counts and litres stay (#604 C3). */
type OrderItem = {
  id: string | null;
  publicReference: string | null;
  customerName: string | null;
  mobile: string | null;
  productId: string;
  productNameFi: string;
  productNameEn: string;
  packageLabelFi: string;
  volumeMl: number;
  priceCents: number | null;
  status: string;
  fulfillmentMethod: "PICKUP" | "DELIVERY";
};

export type DateOrdersEntry = {
  pickupVolumeMl: number;
  pickupCount: number;
  deliveryVolumeMl: number;
  deliveryCount: number;
  totalRevenueCents: number | null;
  productRevenueCents: Record<string, number>;
  orders: OrderItem[];
};

export function DateInspectorDrawer({
  date,
  capacityMl,
  reservedMl,
  soldOut,
  storedRow,
  soldOutReason,
  productName,
  notice,
  ordersData,
  canManage,
  canSoldOut,
  onClose,
  onEditCapacity,
  onFreeze,
  cutoffOverride,
  onCutoffOverride,
  onQuickAdjust,
  quickAdjustDisabled = false,
}: {
  date: string;
  capacityMl: number;
  reservedMl: number;
  soldOut: boolean;
  /** The row the buttons change, when the figures above them are not its own (#882). */
  storedRow?: { capacityMl: number; reservedMl: number; soldOut: boolean } | null;
  soldOutReason?: string | null;
  productName: string;
  notice?: string | null;
  ordersData?: DateOrdersEntry;
  canManage: boolean;
  canSoldOut: boolean;
  onClose: () => void;
  onEditCapacity?: () => void;
  onFreeze: () => void;
  cutoffOverride?: "OPEN" | "CLOSED" | null;
  onCutoffOverride?: (value: "OPEN" | "CLOSED" | null) => void;
  onQuickAdjust?: (deltaMl: number) => void;
  quickAdjustDisabled?: boolean;
}) {
  const dialogRef = useAdminDialogFocus(true, onClose);
  const actionRow = storedRow ?? { capacityMl, reservedMl, soldOut };
  const remainingMl = Math.max(0, capacityMl - reservedMl);
  const countedOrders = ordersData ? ordersData.pickupCount + ordersData.deliveryCount : 0;
  const endedOrders = (ordersData?.orders.length ?? 0) - countedOrders;
  const utilization = capacityMl > 0 ? Math.round((reservedMl / capacityMl) * 100) : 0;

  const formattedDate = formatStorefrontDate(date, "en", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  return (
    <div
      className="availability-inspector-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <aside ref={dialogRef} className="availability-inspector" role="dialog" aria-modal="true" aria-labelledby="availability-inspector-title">
        {/* Drawer Header */}
        <div className="availability-inspector-header">
          <div>
            <span className="eyebrow">Date inspector</span>
            <h3 id="availability-inspector-title" className="text-base font-bold text-ink">{formattedDate}</h3>
            <span className="text-xs muted font-semibold block">{productName}</span>
          </div>
          <button type="button" className="admin-icon-button" onClick={onClose} aria-label="Close date inspector">
            <X aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 flex flex-col gap-5 flex-1">
          {notice && <AdminNotice>{notice}</AdminNotice>}
          {canManage && !onEditCapacity && !notice && <AdminNotice>Select one product in the planner before changing capacity or freezing intake.</AdminNotice>}
          {/* CAPACITY SUMMARY CARD */}
          <section className="card p-4 flex flex-col gap-3 bg-surface-muted/50 border border-line">
            <div className="flex items-center justify-between border-b border-line pb-2">
              <span className="text-xs font-bold uppercase tracking-wider muted">Capacity Summary</span>
              <AdminStatusBadge
                status={soldOut ? "CANCELLED" : utilization >= 75 ? "CAPACITY_NEAR_LIMIT" : "CONFIRMED"}
                label={soldOut ? "Sold Out / Frozen" : utilization >= 75 ? "Near Limit" : "Open"}
              />
            </div>

            <div className="grid grid-cols-3 gap-2 text-center my-1">
              <div className="bg-surface p-2.5 rounded-xl border border-line">
                <span className="text-xs muted font-semibold uppercase block">Total</span>
                <span className="text-lg font-bold text-ink ops-tabular">{litres(capacityMl)}</span>
              </div>
              <div className="bg-surface p-2.5 rounded-xl border border-line">
                <span className="text-xs muted font-semibold uppercase block">Reserved</span>
                <span className="text-lg font-bold text-primary ops-tabular">
                  {litres(reservedMl)} ({utilization}%)
                </span>
              </div>
              <div className="bg-surface p-2.5 rounded-xl border border-line">
                <span className="text-xs muted font-semibold uppercase block">Remaining</span>
                <span className="text-lg font-bold text-emerald-700 ops-tabular">{litres(remainingMl)}</span>
              </div>
            </div>

            {storedRow && <p className="text-xs muted">Stored capacity of this row: {litres(storedRow.capacityMl)}</p>}
            <div className="availability-inspector-actions">
              {canManage && onEditCapacity && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={onEditCapacity}
                >
                  <Pencil aria-hidden="true" />Edit capacity
                </button>
              )}
              {canManage && onQuickAdjust && <>
                <button type="button" className="btn btn-secondary availability-quick-adjust-button" disabled={quickAdjustDisabled || actionRow.capacityMl - 5000 < actionRow.reservedMl} onClick={() => onQuickAdjust(-5000)}><Minus aria-hidden="true" />5 L</button>
                <button type="button" className="btn btn-secondary availability-quick-adjust-button" disabled={quickAdjustDisabled} onClick={() => onQuickAdjust(5000)}><Plus aria-hidden="true" />5 L</button>
              </>}

              {canSoldOut && (
                <button
                  type="button"
                  className={`btn ${
                    actionRow.soldOut ? "btn-secondary" : "btn-danger"
                  }`}
                  onClick={onFreeze}
                >
                  {actionRow.soldOut ? <UnlockKeyhole aria-hidden="true" /> : <LockKeyhole aria-hidden="true" />}{actionRow.soldOut ? "Reopen date" : "Freeze date"}
                </button>
              )}
            </div>

            {soldOutReason && (
              <div className="text-xs p-2.5 rounded-xl bg-amber-50 text-amber-900 border border-amber-200 font-medium">
                Lock reason: <strong>{soldOutReason}</strong>
              </div>
            )}
            {onCutoffOverride && (
              <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                <span className="text-xs muted mr-auto">Same-day cutoff override: {cutoffOverride ?? "Global setting"}</span>
                {cutoffOverride !== "OPEN" && <button type="button" className="btn btn-secondary text-xs" onClick={() => onCutoffOverride("OPEN")}>Allow today</button>}
                {cutoffOverride === "OPEN" && <button type="button" className="btn btn-secondary text-xs" onClick={() => onCutoffOverride(null)}>Use global cutoff</button>}
              </div>
            )}
          </section>

          {/* FULFILLMENT BREAKDOWN & REVENUE */}
          {ordersData && (
            <section className="card p-4 flex flex-col gap-3">
              <div className="border-b border-line pb-2">
                <span className="text-xs font-bold uppercase tracking-wider muted">Fulfillment Breakdown</span>
                <h4 className="text-sm font-bold text-ink mt-0.5">Pickup vs. Delivery Distribution</h4>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200">
                  <span className="font-bold text-emerald-900 flex items-center gap-1.5 text-sm"><MapPin aria-hidden="true" />Pickup</span>
                  <span className="text-emerald-800 font-semibold block mt-1">
                    {litres(ordersData.pickupVolumeMl)} ({ordersData.pickupCount} orders)
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-blue-50/60 border border-blue-200">
                  <span className="font-bold text-blue-900 flex items-center gap-1.5 text-sm"><Truck aria-hidden="true" />Home delivery</span>
                  <span className="text-blue-800 font-semibold block mt-1">
                    {litres(ordersData.deliveryVolumeMl)} ({ordersData.deliveryCount} orders)
                  </span>
                </div>
              </div>

              {ordersData.totalRevenueCents !== null && <div className="flex items-center justify-between p-3 rounded-xl bg-surface-muted border border-line text-xs">
                <span className="font-semibold muted uppercase">Total Business Date Revenue</span>
                <strong className="text-base font-bold text-primary ops-tabular">
                  {formatAdminMoney(ordersData.totalRevenueCents)}
                </strong>
              </div>}
            </section>
          )}

          {/* BOOKED ORDERS LIST */}
          <section className="card p-4 flex flex-col gap-3">
            <div className="border-b border-line pb-2 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider muted">CUSTOMER RESERVATIONS</span>
                <h4 className="text-sm font-bold text-ink">
                  Orders Booked ({countedOrders}){endedOrders > 0 && ` · ${endedOrders} cancelled, rejected or no-show`}
                </h4>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              {(ordersData?.orders ?? []).map((order, index) => (
                <div
                  key={order.id ?? index}
                  className="p-3 rounded-xl border border-line bg-surface flex items-center justify-between gap-3 text-xs hover:border-muted transition-colors"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      {order.id ? <Link
                        className="font-bold text-primary hover:underline ops-tabular"
                        href={`/admin/orders/${order.id}`}
                      >
                        {order.publicReference}
                      </Link> : <span className="font-bold text-ink">{bilingualName({ nameFi: order.productNameFi, nameEn: order.productNameEn })}</span>}
                      <AdminStatusBadge status={order.status} />
                    </div>
                    {order.customerName && <span className="text-ink font-semibold block mt-0.5">{order.customerName}</span>}
                    <span className="muted text-[11px] block">
                      {order.packageLabelFi} ({litres(order.volumeMl)}) · {order.fulfillmentMethod === "PICKUP" ? "Pickup" : "Delivery"}
                    </span>
                  </div>

                  {order.id && <div className="text-right shrink-0">
                    {order.priceCents !== null && <span className="font-bold text-ink block ops-tabular">{formatAdminMoney(order.priceCents)}</span>}
                    <Link
                      className="text-[11px] font-semibold text-primary hover:underline"
                      href={`/admin/orders/${order.id}`}
                    >
                      View order
                    </Link>
                  </div>}
                </div>
              ))}

              {(!ordersData || ordersData.orders.length === 0) && (
                <p className="text-xs muted text-center py-4">No customer orders booked for this date yet.</p>
              )}
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}
