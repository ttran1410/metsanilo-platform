import { describe, expect, it } from "vitest";

import {
  ORDER_DETAIL_CAPABILITY_PERMISSIONS,
  canChangeDeliveryFee,
  canOpenOrderDetailModal,
  resolveOrderDetailCapabilities,
  type OrderDetailCapabilities,
} from "@/app/admin/orders/detail/order-detail-capabilities";

const noCapabilities: OrderDetailCapabilities = {
  canUpdate: false,
  canTransition: false,
  canRecordPayment: false,
  canRecordRefund: false,
  canOverrideRefundWindow: false,
  canDelete: false,
  canOverrideDeliveryFee: false,
  canChangeItemPrice: false,
};

const allCapabilities: OrderDetailCapabilities = {
  canUpdate: true,
  canTransition: true,
  canRecordPayment: true,
  canRecordRefund: true,
  canOverrideRefundWindow: true,
  canDelete: true,
  canOverrideDeliveryFee: true,
  canChangeItemPrice: true,
};

describe("Orders detail permission capabilities", () => {
  it("maps the exact API permissions required by each capability", async () => {
    const checked: string[] = [];
    const result = await resolveOrderDetailCapabilities(async (permission) => {
      checked.push(permission);
      return permission === "orders.update" || permission === "orders.delete";
    });

    expect(ORDER_DETAIL_CAPABILITY_PERMISSIONS).toEqual({
      canUpdate: "orders.update",
      canTransition: "orders.transition",
      canRecordPayment: "orders.payment.write",
      canRecordRefund: "orders.refund",
      canOverrideRefundWindow: "orders.refund.override",
      canDelete: "orders.delete",
      canOverrideDeliveryFee: "delivery.override",
      canChangeItemPrice: "orders.pricing",
    });
    expect(checked.sort()).toEqual([
      "delivery.override",
      "orders.delete",
      "orders.payment.write",
      "orders.pricing",
      "orders.refund",
      "orders.refund.override",
      "orders.transition",
      "orders.update",
    ]);
    expect(result).toEqual({ canUpdate: true, canTransition: false, canRecordPayment: false, canRecordRefund: false, canOverrideRefundWindow: false, canDelete: true, canOverrideDeliveryFee: false, canChangeItemPrice: false });
  });

  it("offers the delivery fee input only when the domain fee rule allows the change", () => {
    const set = { status: "READY", fulfillmentMethod: "DELIVERY", deliveryFeeCents: 500 };
    expect(canChangeDeliveryFee({ ...set, deliveryFeeCents: null }, true, false)).toBe(true);
    expect(canChangeDeliveryFee(set, false, false)).toBe(true);
    expect(canChangeDeliveryFee(set, true, false)).toBe(false);
    expect(canChangeDeliveryFee({ ...set, status: "OUT_FOR_DELIVERY" }, false, false)).toBe(false);
    expect(canChangeDeliveryFee({ ...set, status: "OUT_FOR_DELIVERY" }, true, true)).toBe(true);
    expect(canChangeDeliveryFee({ status: "NEW", fulfillmentMethod: "PICKUP", deliveryFeeCents: 0 }, false, false)).toBe(true);
  });

  it("blocks modal opens that do not match capabilities or order lock state", () => {
    expect(canOpenOrderDetailModal("payment", noCapabilities, "NEW", "UNPAID")).toBe(false);
    expect(canOpenOrderDetailModal("payment", { ...noCapabilities, canRecordPayment: true }, "NEW", "UNPAID")).toBe(true);
    expect(canOpenOrderDetailModal("pricing", { ...noCapabilities, canUpdate: true }, "NEW")).toBe(true);
    expect(canOpenOrderDetailModal("pricing", { ...noCapabilities, canUpdate: true }, "DELIVERED")).toBe(false);
    expect(canOpenOrderDetailModal("pricing", noCapabilities, "NEW")).toBe(false);
    expect(canOpenOrderDetailModal("exception", { ...noCapabilities, canTransition: true }, "NEW")).toBe(true);
    expect(canOpenOrderDetailModal("exception", noCapabilities, "NEW")).toBe(false);
    // Refunds follow the domain rule: any order that is over, never an open one (#523, #716).
    for (const status of ["PICKED_UP", "DELIVERED", "REFUNDED", "CUSTOMER_DECLINED", "CANCELLED", "CANCELLED_BY_CUSTOMER", "REJECTED", "NO_SHOW"]) expect(canOpenOrderDetailModal("refund", { ...noCapabilities, canRecordRefund: true }, status)).toBe(true);
    for (const status of ["NEW", "READY", "OUT_FOR_DELIVERY"]) expect(canOpenOrderDetailModal("refund", { ...noCapabilities, canRecordRefund: true }, status)).toBe(false);
    expect(canOpenOrderDetailModal("refund", { ...allCapabilities, canRecordRefund: false }, "DELIVERED")).toBe(false);
  });

  it("offers Record Payment only while something is owed: payment status UNPAID on an order that isn't cancelled (#653)", () => {
    const payer = { ...noCapabilities, canRecordPayment: true };
    expect(canOpenOrderDetailModal("payment", payer, "DELIVERED", "UNPAID")).toBe(true);
    for (const paymentStatus of ["PAID", "PENDING_FEE", "PARTIALLY_REFUNDED", "REFUNDED", undefined]) {
      expect(canOpenOrderDetailModal("payment", payer, "DELIVERED", paymentStatus)).toBe(false);
    }
    for (const status of ["CUSTOMER_DECLINED", "CANCELLED", "CANCELLED_BY_CUSTOMER", "REJECTED", "NO_SHOW"]) expect(canOpenOrderDetailModal("payment", payer, status, "UNPAID")).toBe(false);
    expect(canOpenOrderDetailModal("payment", noCapabilities, "DELIVERED", "UNPAID")).toBe(false);
  });
});
