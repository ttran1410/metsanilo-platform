"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PaymentMethod } from "@/domain/payment-methods";
import { permissionLabel } from "@/lib/permissions";
import { readAdminResponse } from "../../shared/admin-response";
import { AdminButton } from "../../ui/admin-controls";
import { usePhone } from "../../ui/admin-list";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { moveOrders } from "../actions/move-orders";
import { writeToCustomer } from "../detail/contact-customer";
import type { AdminOrder } from "../types/admin-order";
import { Deliveries } from "./deliveries";
import { STEPS, type ProductLabel, type Step } from "./order-presentation";
import type { WorkspaceMode } from "./orders-url-state";
import { shopToday } from "../../shared/shop-location";
import { PackingBoard } from "./packing-board";
import { PickupDesk } from "./pickup-desk";
import "./order-boards.css";

/** Every order of one day, page by page: litres to pick and the packing slip must not miss any. */
export async function loadDayOrders(day: string) {
  const orders = new Map<string, AdminOrder>();
  for (let page = 1; ; page += 1) {
    const response = await fetch(`/api/admin/orders?${new URLSearchParams({ from: day, to: day, archived: "false", sort: "stage", direction: "asc", page: String(page), pageSize: "100" })}`, { cache: "no-store" });
    const body = await readAdminResponse(response);
    if (!response.ok) throw new Error(body.message ?? "The orders did not load.");
    // An order that changed in between can come on two pages.
    for (const order of body.data.items as AdminOrder[]) orders.set(order.id, order);
    if (!body.data.hasNextPage) return [...orders.values()];
  }
}

/** The day's orders. A reload that fails keeps the old ones in view and says so. */
function useDayOrders(day: string) {
  const [loaded, setLoaded] = useState<{ day: string; orders: AdminOrder[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((current) => current + 1), []);
  useEffect(() => {
    let current = true;
    loadDayOrders(day).then((orders) => { if (current) { setLoaded({ day, orders }); setFailed(false); } }, () => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [day, version]);
  useEffect(() => {
    // Somebody comes back from a phone call or the map.
    const onVisible = () => { if (document.visibilityState === "visible") reload(); };
    window.addEventListener("metsanilo:orders-refreshed", reload);
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.removeEventListener("metsanilo:orders-refreshed", reload); document.removeEventListener("visibilitychange", onVisible); };
  }, [reload]);
  return { orders: loaded?.day === day ? loaded.orders : null, failed, reload };
}

export type BoardProps = {
  orders: AdminOrder[];
  products: ProductLabel[];
  phone: boolean;
  canTransition: boolean;
  canUpdate: boolean;
  /** Steps that berries leaving the shop need: they ask first. */
  onAsk: (order: AdminOrder, step: Step) => void;
};

/** Today's packing board, pickup desk or deliveries (#948). */
export function OrderDayBoard({ mode, methods, canRecordPayment, openId, onOpen, onPrint, ...shared }: Omit<BoardProps, "orders" | "phone"> & {
  mode: Exclude<WorkspaceMode, "TABLE">;
  methods: PaymentMethod[];
  canRecordPayment: boolean;
  openId: string;
  onOpen: (id: string) => void;
  onPrint: (orders: AdminOrder[]) => void;
}) {
  const phone = usePhone();
  const { orders, failed, reload } = useDayOrders(shopToday());
  /** The version each moved order had, until the board shows the next one. The ref is for a second click before that is drawn. */
  const [moving, setMoving] = useState<Record<string, number>>({});
  const movingNow = useRef<Record<string, number>>({});
  function markMoving(id: string, version: number) {
    movingNow.current = { ...movingNow.current, [id]: version };
    setMoving(movingNow.current);
  }
  const [refused, setRefused] = useState("");
  /** The order being handed over. Another row or Back does not take it away before the answer is there. */
  const [savingId, setSavingId] = useState("");
  const current = useRef({ savingId: "", openId, mounted: true });
  useEffect(() => { current.current.openId = openId; }, [openId]);
  useEffect(() => { const state = current.current; state.mounted = true; return () => { state.mounted = false; }; }, []);

  async function move(order: AdminOrder, step: Step) {
    if (movingNow.current[order.id] === order.version) return;
    markMoving(order.id, order.version);
    setRefused("");
    const { failures } = await moveOrders([order], step);
    if (!failures.length) { showAdminToast(`${order.publicReference} ${STEPS[step].past}`, writeToCustomer(order, step)); return; }
    markMoving(order.id, 0);
    setRefused(`${order.publicReference}, ${order.customerName}: ${failures[0].reason}.`);
  }

  const board = { ...shared, phone };
  const handover = {
    methods, canRecordPayment,
    openId: savingId || openId,
    onOpen: (id: string) => { if (current.current.mounted && !current.current.savingId) onOpen(id); },
    onSaving: (id: string, saving: boolean) => {
      current.current.savingId = saving ? id : "";
      setSavingId(saving ? id : "");
      // Back was pressed meanwhile: a refusal must still be read.
      if (!saving && current.current.mounted && current.current.openId !== id) onOpen(id);
    },
  };
  return <div className="ui-board" data-mode={mode}>
    {refused && <AdminNote kind="partial-failure" title="The order was not moved." text={refused} onClose={() => setRefused("")} />}
    {failed && <AdminNote kind="blocking-error" title={orders ? "This may be out of date." : "Orders did not load."} text={orders ? "The newest orders did not load." : "Nothing was lost or changed. Check your connection."} action={<AdminButton size="small" onClick={reload}>Try again</AdminButton>} />}
    {!shared.canTransition && <AdminNote kind="information" id="orders-view-only" title="You can look, but not change orders." text={`Ask an admin for the permission “${permissionLabel("orders.transition")}”.`} />}
    {!orders ? !failed && <div className="ui-board-loading" role="status"><span className="sr-only">Loading orders</span>{[1, 2, 3].map((item) => <span className="ui-list-shape" key={item} />)}</div>
      : mode === "KANBAN" ? <PackingBoard {...board} orders={orders} isMoving={(order) => moving[order.id] === order.version} onMove={(order, step) => void move(order, step)} onPrint={onPrint} />
        : mode === "TERMINAL" ? <PickupDesk {...board} {...handover} orders={orders} />
          : <Deliveries {...board} {...handover} orders={orders} />}
  </div>;
}
