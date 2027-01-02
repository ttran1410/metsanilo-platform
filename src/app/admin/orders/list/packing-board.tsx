"use client";

import { useEffect, useRef, useState, type FocusEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleCheck, PackageCheck, PackageOpen } from "lucide-react";
import { AdminButton, AdminButtonLink, AdminProductName } from "../../ui/admin-controls";
import { shopToday } from "../../shared/shop-location";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { AdminRowActionMenu } from "../../ui/admin-row-action-menu";
import type { AdminOrder } from "../types/admin-order";
import { CancelRequestMark } from "./cancel-request-mark";
import { CustomerMessageLines } from "./customer-message";
import type { BoardProps } from "./order-day-board";
import { berryColor, nextStep, OrderBerries, orderCount, orderLitres, ordersLitres, orderMethod, orderPackages, OrderPackages, realOrders, STEPS, type ProductLabel, type Step } from "./order-presentation";
import { TestOrderMark } from "./test-order-mark";

const COLUMNS = [
  { status: "CONFIRMED", title: "Confirmed", phoneTitle: "To pick", Icon: CircleCheck, empty: "Nothing waits to be picked" },
  { status: "PICKING", title: "Picking", phoneTitle: "Picking", Icon: PackageOpen, empty: "Nothing is being picked" },
  { status: "READY", title: "Ready", phoneTitle: "Ready", Icon: PackageCheck, empty: "Nothing waits for handover" },
] as const;
type Column = (typeof COLUMNS)[number]["status"];

/** Litres still to pick per berry, in the shop's order of berries. */
function toPick(orders: AdminOrder[], products: ProductLabel[]) {
  const berries = new Map<string, { name: string; color: ProductLabel["color"]; place: number; ml: number }>();
  for (const { productId, productNameEn, status, volumeMl } of realOrders(orders)) {
    if (status !== "CONFIRMED" && status !== "PICKING") continue;
    const place = products.findIndex(({ id }) => id === productId);
    const berry = berries.get(productId) ?? { name: products[place]?.nameEn ?? productNameEn, color: products[place]?.color ?? null, place: place < 0 ? products.length : place, ml: 0 };
    berries.set(productId, { ...berry, ml: berry.ml + volumeMl });
  }
  return [...berries].map(([id, berry]) => ({ id, ...berry })).sort((a, b) => a.place - b.place);
}

/** The browser drops the focus when its card leaves the column. It goes to the card now in that place, or to the column's title after the last one. */
function useFocusAfterMove(orders: AdminOrder[]) {
  const lists = useRef<Partial<Record<Column, HTMLUListElement | null>>>({});
  const titles = useRef<Partial<Record<Column, HTMLElement | null>>>({});
  // React sends no blur for a removed card, so its place is still known.
  const focused = useRef<{ status: Column; place: number } | null>(null);
  useEffect(() => {
    if (!focused.current || document.activeElement !== document.body) return;
    const { status, place } = focused.current;
    const cards = [...lists.current[status]?.children ?? []];
    // The card's step comes last in it, before only the customer's message.
    const step = [...cards[Math.min(place, cards.length - 1)]?.querySelectorAll<HTMLElement>("button, a") ?? []].filter((control) => !control.closest(".ui-message-lines")).at(-1);
    (step ?? titles.current[status])?.focus();
  }, [orders]);
  return {
    list: (status: Column) => ({
      ref: (list: HTMLUListElement | null) => { lists.current[status] = list; },
      onFocus: (event: FocusEvent<HTMLUListElement>) => { focused.current = { status, place: [...event.currentTarget.children].findIndex((card) => card.contains(event.target)) }; },
      onBlur: () => { focused.current = null; },
    }),
    title: (status: Column) => ({ tabIndex: -1, ref: (title: HTMLElement | null) => { titles.current[status] = title; } }),
  };
}

/** These are in no column, so packing could end without them (#931). */
function NotConfirmed({ count }: { count: number }) {
  if (count === 0) return null;
  const today = shopToday();
  return <AdminNote kind="blocking-warning" text={count === 1 ? "1 order for today is not confirmed yet." : `${count} orders for today are not confirmed yet.`}
    action={<AdminButtonLink size="small" href={`/admin/orders?view=NEEDS_CONFIRMATION&from=${today}&to=${today}`}>{count === 1 ? "Show it" : "Show them"}</AdminButtonLink>} />;
}

export function PackingBoard({ orders, products, phone, canTransition, canUpdate, isMoving, onMove, onAsk, onPrint }: BoardProps & {
  isMoving: (order: AdminOrder) => boolean;
  onMove: (order: AdminOrder, step: Step) => void;
  onPrint: (orders: AdminOrder[]) => void;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<Column>("CONFIRMED");
  const columns = COLUMNS.map((column) => ({ ...column, orders: orders.filter(({ status }) => status === column.status) })).map((column) => ({ ...column, counted: realOrders(column.orders) }));
  const berries = toPick(orders, products);
  const notConfirmed = <NotConfirmed count={realOrders(orders).filter(({ status }) => status === "NEW").length} />;
  const focus = useFocusAfterMove(orders);

  function action(order: AdminOrder) {
    const next = canTransition ? nextStep(order) : null;
    const size = phone ? "large" : "small";
    if (!next) return null;
    if ("blocked" in next) return canUpdate ? <AdminButtonLink size={size} href={`/admin/orders/${order.id}`}>Set the fee</AdminButtonLink> : <span className="ui-order-due">Fee missing</span>;
    // The desk takes the money and hands over in one step.
    if (next.step === "PICKED_UP") return <AdminButtonLink size={size} href={`/admin/orders?mode=TERMINAL&open=${order.id}`}>{STEPS.PICKED_UP.one}</AdminButtonLink>;
    if (next.step === "OUT_FOR_DELIVERY") return <AdminButton size={size} onClick={() => onAsk(order, "OUT_FOR_DELIVERY")}>{STEPS.OUT_FOR_DELIVERY.one}</AdminButton>;
    return <AdminButton size={size} saving={isMoving(order)} onClick={() => onMove(order, next.step)}>{STEPS[next.step].one}</AdminButton>;
  }

  if (phone) {
    const shown = columns.find(({ status }) => status === tab)!;
    return <>
      {notConfirmed}
      <nav className="ui-board-tabs" aria-label="Packing steps">{columns.map(({ status, phoneTitle, counted }) => <button key={status} type="button" aria-pressed={status === tab} onClick={() => setTab(status)}>{phoneTitle} <span>{counted.length}</span></button>)}</nav>
      <p className="ui-board-sum" {...focus.title(tab)}>{shown.orders.length === 0 ? shown.empty : `${orderCount(shown.counted)}, ${ordersLitres(shown.counted)}`}</p>
      <ul className="ui-board-cards" {...focus.list(tab)}>{shown.orders.map((order) => <li className="ui-board-card" key={order.id}>
        <strong className="ui-board-berries"><OrderPackages order={order} products={products} /></strong>
        <div className="ui-board-line"><p>{order.customerName}<small><Link href={`/admin/orders/${order.id}`}>{order.publicReference}</Link>, {orderMethod(order).toLowerCase()}</small></p>{action(order)}</div>
        <TestOrderMark order={order} />
        <CancelRequestMark order={order} />
        <CustomerMessageLines order={order} />
      </li>)}</ul>
    </>;
  }
  return <>
    {notConfirmed}
    <section className="ui-board-pick" aria-labelledby="ui-board-pick-title">
      <h2 id="ui-board-pick-title">To pick today</h2>
      {berries.length ? <ul>{berries.map(({ id, name, color, ml }) => <li key={id}><AdminProductName color={color}>{name} <strong>{orderLitres(ml)}</strong></AdminProductName></li>)}</ul> : <p>Everything is picked</p>}
    </section>
    <div className="ui-board-columns">{columns.map(({ status, title, Icon, empty, orders: waiting, counted }) => <section key={status} aria-label={title}>
      <header><Icon aria-hidden="true" /><h2 {...focus.title(status)}>{title}</h2><span>{counted.length}</span><span>{ordersLitres(counted)}</span></header>
      {waiting.length === 0 ? <p className="ui-board-empty">{empty}</p> : <ul {...focus.list(status)}>{waiting.map((order) => <li className="ui-board-card" key={order.id}>
        <strong>{order.quantity > 1 ? <AdminProductName color={berryColor(order, products)}>{order.productNameEn} {orderPackages(order)}</AdminProductName> : <OrderBerries order={order} products={products} />}</strong>
        <AdminRowActionMenu compact="row" label={`More for ${order.publicReference}`} items={[
          { id: "open", label: "Open order", onClick: () => router.push(`/admin/orders/${order.id}`) },
          { id: "print", label: "Print packing slip", onClick: () => onPrint([order]) },
          { id: "copy", label: "Copy order number", onClick: () => void navigator.clipboard.writeText(order.publicReference).then(() => showAdminToast(`${order.publicReference} copied`), () => undefined) },
        ]} />
        <p>{order.customerName}, {orderMethod(order).toLowerCase()}<small>{order.publicReference}</small></p>
        {action(order)}
        <TestOrderMark order={order} />
        <CancelRequestMark order={order} />
        <CustomerMessageLines order={order} />
      </li>)}</ul>}
    </section>)}</div>
  </>;
}
