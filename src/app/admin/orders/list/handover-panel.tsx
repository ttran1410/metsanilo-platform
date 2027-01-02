"use client";

import { useId, useRef, useState } from "react";
import { X } from "lucide-react";
import type { PaymentMethod } from "@/domain/payment-methods";
import { permissionLabel } from "@/lib/permissions";
import { AdminConfirmDialog, AdminDialog, useAdminDialogFocus } from "../../presentation";
import { AdminRequestError } from "../../shared/admin-response";
import { checkAdminConnection } from "../../ui/admin-connection-bar";
import { AdminButton, AdminButtonLink, AdminIconButton, AdminSegmented } from "../../ui/admin-controls";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { handOverOrder, recordNobodyHome } from "../actions/order-admin-actions";
import type { AdminOrder } from "../types/admin-order";
import { orderAddress, orderDay, orderDueCents, orderMoney, OrderPackages, OrderPayment, OrderStatusBadge, type ProductLabel } from "./order-presentation";
import { TestOrderMark } from "./test-order-mark";
import { shopToday } from "../../shared/shop-location";

const METHOD_LABELS: Record<PaymentMethod, string> = { MOBILEPAY: "MobilePay", CASH: "Cash", CARD: "Card", BANK_TRANSFER: "Bank transfer", OTHER: "Other" };
/** What people pay with face to face. The other methods show only when all of these are turned off. */
const AT_HANDOVER: PaymentMethod[] = ["MOBILEPAY", "CASH", "CARD"];
function handoverMethods(enabled: PaymentMethod[]) {
  const usual = AT_HANDOVER.filter((method) => enabled.includes(method));
  return usual.length ? usual : enabled;
}

/** The panel can take the money for this order, so one step does both. */
export const canTakePaymentAtHandover = (order: AdminOrder, methods: PaymentMethod[], canRecordPayment: boolean) => canRecordPayment && methods.length > 0 && orderDueCents(order) > 0;

type Props = {
  order: AdminOrder;
  products: ProductLabel[];
  /** The payment methods the shop has turned on. */
  methods: PaymentMethod[];
  canTransition: boolean;
  canRecordPayment: boolean;
  /** Over the page, as on a phone and in the Orders list, or beside the list. */
  modal: boolean;
  /** This order is being saved. Until it ends the panel stays, so the outcome is always seen. */
  onSaving?: (saving: boolean) => void;
  onClose: () => void;
  /** The order left the shop. */
  onDone: () => void;
};

/** One customer at the desk or at the door: takes the money and hands over in one request. Give it the order's ID as `key`, so every order gets its own retry key. */
export function HandoverPanel({ order, products, methods, canTransition, canRecordPayment, modal, onSaving, onClose, onDone }: Props) {
  const titleId = useId();
  const delivery = order.fulfillmentMethod === "DELIVERY";
  const dueCents = orderDueCents(order);
  // Without payment access the panel knows that the order is unpaid, not how much is owed.
  const unpaid = dueCents > 0 || order.handoverUnpaid === true;
  const choices = handoverMethods(methods);
  const takesPayment = canTakePaymentAtHandover(order, methods, canRecordPayment);
  const [chosen, setChosen] = useState<PaymentMethod | null>(null);
  const method = chosen && choices.includes(chosen) ? chosen : choices[0];
  // The same for every attempt on this order, so trying again after a lost answer records nothing twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [saving, setSaving] = useState<"HANDOVER" | "LATER" | "NOBODY_HOME" | null>(null);
  /** `saving` for the next click, which can come before the panel is drawn again. */
  const busy = useRef(false);
  function setBusy(what: typeof saving) {
    busy.current = what !== null;
    setSaving(what);
    onSaving?.(what !== null);
  }
  const [askingLater, setAskingLater] = useState(false);
  const [error, setError] = useState<{ title: string; text: string } | null>(null);
  const dialogRef = useAdminDialogFocus<HTMLElement>(modal && !askingLater, () => { if (!saving) onClose(); });

  const done = delivery ? "Delivered." : "Handed over.";
  const act = delivery ? "mark delivered" : "hand over";
  const actAlone = delivery ? "Mark delivered" : "Hand over";
  const canHandOver = canTransition && order.status === (delivery ? "OUT_FOR_DELIVERY" : "READY");

  async function handOver(withPayment: boolean) {
    if (busy.current) return;
    setBusy(withPayment || !unpaid ? "HANDOVER" : "LATER");
    setError(null);
    try {
      await handOverOrder({ orderId: order.id, expectedVersion: order.version, idempotencyKey, ...(withPayment && { payment: { amountCents: dueCents, method } }) });
      showAdminToast(withPayment ? `${orderMoney(dueCents)} recorded. ${done}` : dueCents > 0 ? `${done} ${orderMoney(dueCents)} is on Unpaid.` : unpaid ? `${done} The order is still unpaid.` : done);
      setBusy(null);
      onDone();
    } catch (failure) {
      if (failure instanceof AdminRequestError && failure.status < 500) {
        // An earlier try did arrive, with another payment.
        if (failure.code === "IDEMPOTENCY_CONFLICT") setError({ title: "An earlier try was saved.", text: "The order is loaded again. Open it to check the payment." });
        else setError({ title: "Nothing was saved.", text: failure.code === "STALE_VERSION" ? "Someone else changed this order. It is loaded again: check it, then try again." : failure.message });
        // The order on this screen is old.
        if (failure.status === 409) window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
      } else {
        setError({ title: "The answer did not arrive.", text: "It is not known whether this was saved. Try again: nothing is recorded twice." });
        void checkAdminConnection();
      }
      setAskingLater(false);
      setBusy(null);
    }
  }

  async function nobodyHome() {
    if (busy.current) return;
    setBusy("NOBODY_HOME");
    setError(null);
    try {
      await recordNobodyHome(order.id);
      showAdminToast("Nobody home is recorded. The order is still on its way.");
      setBusy(null);
      onClose();
    } catch (failure) {
      if (failure instanceof AdminRequestError && failure.status < 500) setError({ title: "Nothing was saved.", text: failure.message });
      else {
        setError({ title: "The answer did not arrive.", text: "Look in the order's activity before you record it again." });
        void checkAdminConnection();
      }
      setBusy(null);
    }
  }

  const laterQuestion = {
    title: delivery ? "Mark delivered without payment?" : "Hand over without payment?",
    description: dueCents > 0 ? `${order.customerName} still owes ${orderMoney(dueCents)}.` : "The order is not paid.",
    children: <AdminNote kind="blocking-warning" text={dueCents > 0 ? "The order stays on the Unpaid list until the money is recorded." : "It stays unpaid after the handover."} />,
  };
  const backToPayment = () => setAskingLater(false);
  // Going back for the money is the main answer, for Enter and the focus too.
  const askLater = askingLater && (takesPayment ? <AdminDialog {...laterQuestion} busy={saving !== null} cancelLabel={null} onClose={backToPayment} onSubmit={backToPayment} actions={<>
    <AdminButton saving={saving === "LATER"} onClick={() => void handOver(false)}>{actAlone}, pay later</AdminButton>
    <AdminButton type="submit" kind="main" data-first-focus disabled={saving !== null}>Take payment first</AdminButton>
  </>} />
    : <AdminConfirmDialog open {...laterQuestion} cancelLabel="Back" confirmLabel={`${actAlone}, pay later`} onCancel={backToPayment} onConfirm={() => handOver(false)} />);
  // Two panels over each other would both take Escape.
  if (modal && askingLater) return askLater;

  const panel = <>
    <header>
      <div><h2 id={titleId}>{order.customerName}</h2><p>{delivery ? orderAddress(order) || "Address missing" : order.publicReference}</p></div>
      <TestOrderMark order={order} />
      {(!modal || order.status !== (delivery ? "OUT_FOR_DELIVERY" : "READY")) && <OrderStatusBadge status={order.status} />}
      <AdminIconButton kind="quiet" label="Close" icon={<X aria-hidden="true" />} onClick={() => { if (!saving) onClose(); }} />
    </header>
    <div className="ui-handover-body">
      <p className="ui-handover-berries"><OrderPackages order={order} products={products} /></p>
      <p className="ui-handover-money"><span>{dueCents > 0 ? "To collect" : order.paymentStatus === undefined ? "Total" : "Payment"}</span><strong>{dueCents > 0 ? orderMoney(dueCents) : <OrderPayment order={order} />}</strong></p>
      {error && <AdminNote kind="blocking-error" title={error.title} text={error.text} />}
      {canHandOver && order.fulfillmentDate > shopToday() && <AdminNote kind="blocking-warning" title={`This order is for ${orderDay(order.fulfillmentDate)}.`} text="Check that you have the right order." />}
      {canHandOver && takesPayment && <div className="ui-handover-method"><span aria-hidden="true">Paid with</span><AdminSegmented label="Paid with" value={method} options={choices.map((value) => ({ value, label: METHOD_LABELS[value] }))} onChange={setChosen} /></div>}
      {canHandOver && unpaid && !takesPayment && <AdminNote kind="blocking-warning" text={canRecordPayment ? "No payment method is turned on in Settings." : `You cannot record payments. Ask an admin for the permission “${permissionLabel("orders.payment.write")}”.`} />}
      {canTransition && !canHandOver && <AdminNote kind="blocking-warning" text={order.completedAt ? "This order has left the shop already." : "This order cannot be handed over now. Its state is shown above."} />}
    </div>
    <footer>
      {canHandOver && (takesPayment ? <>
        <AdminButton kind="main" size="large" saving={saving === "HANDOVER"} disabled={saving !== null && saving !== "HANDOVER"} onClick={() => void handOver(true)}>Take {orderMoney(dueCents)} and {act}</AdminButton>
        <AdminButton kind={delivery ? "second" : "quiet"} size="large" disabled={saving !== null} onClick={() => setAskingLater(true)}>{actAlone}, pay later</AdminButton>
      </> : <AdminButton kind="main" size="large" saving={saving === "HANDOVER"} disabled={saving !== null && saving !== "HANDOVER"} onClick={() => unpaid ? setAskingLater(true) : void handOver(false)}>{actAlone}{unpaid && ", pay later"}</AdminButton>)}
      {canHandOver && delivery && <AdminButton kind="quiet" size="large" saving={saving === "NOBODY_HOME"} disabled={saving !== null && saving !== "NOBODY_HOME"} onClick={() => void nobodyHome()}>Nobody home</AdminButton>}
      {!canHandOver && <AdminButtonLink size="large" href={`/admin/orders/${order.id}`}>Open order</AdminButtonLink>}
    </footer>
  </>;
  if (!modal) return <><aside className="ui-handover" aria-labelledby={titleId}>{panel}</aside>{askLater}</>;
  return <div className="ui-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
    <section ref={dialogRef} className="ui-dialog ui-handover" role="dialog" aria-modal="true" aria-labelledby={titleId}>{panel}</section>
  </div>;
}
