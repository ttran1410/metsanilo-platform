"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Ban, Copy, HandCoins, Pencil, Printer, Tag, Trash2, TriangleAlert, Truck, Undo2, User, UserX } from "lucide-react";
import { firstName } from "@/domain/order-message";
import { holdsLitres, isCapacityReleasingStatus, takesLitres, WHY_CANCEL, type OrderStatus } from "@/domain/order-transitions";
import { cameInBy } from "@/lib/order-sources";
import { permissionLabel } from "@/lib/permissions";
import { adminRequest } from "@/app/admin/shared/admin-response";
import { AdminDialog } from "../../presentation";
import { FALLBACK_ORDER_SOURCES, getAdminOrderSources } from "../../shared/reference-data-cache";
import { AdminButton, AdminButtonLink } from "../../ui/admin-controls";
import { AdminHeaderActions, AdminHeading } from "../../ui/admin-header-actions";
import { usePhone } from "../../ui/admin-list";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { AdminRowActionMenu, type ActionMenuItem } from "../../ui/admin-row-action-menu";
import { NOBODY_HOME } from "../actions/order-admin-actions";
import { describeFailure, sendOrderRequest, type OrderFailure, type OrderRequest } from "../actions/order-page-requests";
import { writeToCustomer } from "../detail/contact-customer";
import { CustomerLinkCard } from "../detail/customer-link";
import { BerriesCard, copyToClipboard, CustomerCard, MessageCard, NotesCard, OrderProgress, PaymentCard } from "../detail/order-cards";
import { orderEditLabel, type OrderDetailCapabilities } from "../detail/order-detail-capabilities";
import type { OrderDetail } from "../detail/order-detail-query";
import { OrderDialogs } from "../detail/order-dialogs";
import { orderFacts, waitingFor, type OrderDialog } from "../detail/order-facts";
import { WhoIsOrdering } from "../detail/who-is-ordering";
import { BatchPackingSlip } from "../list/batch-packing-slip";
import { orderDay, orderLitres, orderMoment, OrderStatusBadge, orderMoney, OrderStatusIcon, STEPS, type ProductLabel } from "../list/order-presentation";
import { TestOrderMark } from "../list/test-order-mark";
import { AddReviewDialog } from "../../reviews/review-dialogs";
import { whoCanGetThem } from "../../waiting-list/waiting-list-requests";
import "../detail/order-page.css";

type OpenDialog = { kind: OrderDialog; retryKey: string; /** Asked for while the page was old, so it shows with the newest order. */ waits: boolean };
type ShownFailure = OrderFailure & { kind: OrderRequest["kind"] };

const NOT_LOADED: OrderFailure = { title: "The newest version did not load.", text: "Try again.", unknown: false, stale: true };

export function OrderDetailView({ initial, updated = false, products = [], capabilities, canChangeCustomers = false, canReadCustomers = false, canCreateReviews = false, canReadWaitingList = false }: {
  initial: OrderDetail;
  /** The edit form saved and came back here. */
  updated?: boolean;
  products?: ProductLabel[];
  capabilities: OrderDetailCapabilities;
  /** Offers the answers about who is ordering that change a saved customer. */
  canChangeCustomers?: boolean;
  canReadCustomers?: boolean;
  /** Asking for a review, and adding what the customer answered (#1219). */
  canCreateReviews?: boolean;
  /** After litres came free, says who on the waiting list can get them (#1197). */
  canReadWaitingList?: boolean;
}) {
  const router = useRouter();
  const phone = usePhone();
  const [detail, setDetail] = useState(initial);
  const [opened, setOpened] = useState<OpenDialog | null>(null);
  /** What is being saved, so only its own button says so. */
  const [saving, setSaving] = useState<OrderRequest["kind"] | null>(null);
  const running = useRef(false);
  const [failure, setFailure] = useState<ShownFailure | null>(null);
  /** The server has a newer order than the page. No next step leaves with the version that the page still shows. */
  const [outdated, setOutdated] = useState<"loading" | "failed" | null>(null);
  const loading = useRef<Promise<boolean> | null>(null);
  const loads = useRef({ started: 0, shown: 0 });
  const [answering, setAnswering] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [sources, setSources] = useState(FALLBACK_ORDER_SOURCES);

  const { order } = detail;
  const { canUpdate, canTransition } = capabilities;
  const access = { canChangeCustomers, canReadCustomers };
  const facts = orderFacts(detail, capabilities, access);
  const { step, asksWho, can, closed } = facts;
  const question = useRef<HTMLDivElement>(null);
  // Someone else's change can take away what an open dialog is for.
  const dialog = opened && !opened.waits && can[opened.kind] ? opened : null;

  useEffect(() => {
    let current = true;
    void getAdminOrderSources().then((loaded) => { if (current && loaded) setSources(loaded); });
    return () => { current = false; };
  }, []);
  useEffect(() => {
    if (!updated) return;
    showAdminToast("Order saved");
    // A reload must not say it again.
    const next = new URLSearchParams(window.location.search);
    next.delete("updated");
    window.history.replaceState(null, "", `${window.location.pathname}${next.size ? `?${next}` : ""}`);
  }, [updated]);

  // The newest order can move or remove the button that opened a window. The focus then goes to the next step.
  useEffect(() => {
    if (opened) return () => { if (document.activeElement === document.body) document.querySelector<HTMLElement>(":is(#ui-header-actions, .ui-order-bar) .ui-button-main")?.focus(); };
  }, [opened]);

  const reload = useCallback(async () => {
    const turn = ++loads.current.started;
    const latest = await adminRequest<OrderDetail>(`/api/admin/orders/${initial.order.id}`, { cache: "no-store" });
    // A slow answer never replaces a newer one.
    if (turn < loads.current.shown) return latest;
    loads.current.shown = turn;
    setDetail(latest);
    window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
    return latest;
  }, [initial.order.id]);

  /** True when the page shows the newest order. */
  function loadNewest(failed: ShownFailure) {
    setOutdated("loading");
    const load = async () => {
      const loaded = await reload().then(() => true, () => false);
      loading.current = null;
      setSaving(null);
      setOutdated(loaded ? null : "failed");
      if (!loaded) setFailure(failed);
      setOpened((current) => current?.waits ? loaded ? { ...current, waits: false } : null : current);
      return loaded;
    };
    return loading.current = load();
  }

  function open(kind: OrderDialog) {
    setFailure(null);
    setOpened({ kind, retryKey: crypto.randomUUID(), waits: outdated !== null });
    if (outdated === "failed") void loadNewest({ ...NOT_LOADED, kind: "status" });
  }

  async function send(request: OrderRequest, done: string) {
    // A note has no version, so it only waits.
    if (request.kind === "notes") await loading.current;
    else if (loading.current) return false;
    if (running.current) return false;
    if (outdated === "failed" && request.kind !== "notes") {
      setSaving(request.kind);
      setFailure(null);
      if (await loadNewest({ ...NOT_LOADED, kind: request.kind })) setFailure({ kind: request.kind, title: "The newest version is shown now.", text: "Check it, then try again.", unknown: false, stale: true });
      return false;
    }
    running.current = true;
    setSaving(request.kind);
    // A note changes nothing about what the page says of another action.
    setFailure((current) => request.kind === "notes" && current?.kind !== "notes" ? current : null);
    try {
      await sendOrderRequest(order.id, request);
    } catch (error) {
      const refused = describeFailure(error, request);
      const latest = refused.stale ? await reload().catch(() => null) : null;
      if (latest && opened && !orderFacts(latest, capabilities, access).can[opened.kind]) {
        setOpened(null);
        setFailure({ ...refused, kind: request.kind, text: refused.unknown ? "The order was loaded again, and this is already done or no longer possible. Check it below." : "The newest version is shown now." });
      } else if (!latest && refused.stale && !refused.unknown) {
        setOutdated("failed");
        setFailure({ ...refused, kind: request.kind, text: `${NOT_LOADED.title} ${NOT_LOADED.text}` });
      } else setFailure({ ...refused, kind: request.kind });
      running.current = false;
      setSaving(null);
      return false;
    }
    if (request.kind !== "notes") setOpened(null);
    showAdminToast(done, request.kind === "status" ? writeToCustomer(facts.row, request.payload.status as OrderStatus) : undefined);
    const freed = request.kind === "delete" ? holdsLitres(order) : takesLitres(order) && !facts.closed && (request.kind === "status" && isCapacityReleasingStatus(request.payload.status));
    if (freed && canReadWaitingList) void whoCanGetThem(order.productId, order.fulfillmentDate).then((who) => {
      if (who) showAdminToast(`${done}. ${orderLitres(order.volumeMl)} free for ${orderDay(order.fulfillmentDate)}. ${who.text}`, who.next);
    });
    const cancelled = request.kind === "status" && request.payload.reason !== undefined;
    // On a phone a cancelled order is done with, unless its money must go back.
    if (request.kind === "delete" || (phone && cancelled && !facts.heldCents)) {
      window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
      // The page takes no more steps until the list is there.
      setOutdated("loading");
      router.push("/admin/orders");
      return true;
    }
    running.current = false;
    const old: ShownFailure = { kind: request.kind, title: "Saved, but this page is old.", text: "Reload the page to see the newest version.", unknown: false, stale: true };
    if (request.kind === "notes") {
      // A note leaves the version as it is, so the next step need not wait.
      setSaving(null);
      await reload().catch(() => setFailure(old));
    } else await loadNewest(old);
    return true;
  }

  function takeStep() {
    if (outdated === "loading") return;
    if (asksWho) {
      setFailure({ kind: "status", title: "Not confirmed.", text: "Answer the question about the customer first.", unknown: false, stale: false });
      question.current?.focus();
      return;
    }
    if (!step) return;
    if (can.confirm) return open("confirm");
    if (can.handover) return open("handover");
    const complete = (step === "PICKED_UP" || step === "DELIVERED") && detail.paymentSummary;
    void send({ kind: "status", payload: { status: step, expectedVersion: order.version } }, complete ? `${step === "PICKED_UP" ? "Handed over" : "Delivered"}. The order is complete.` : `Order ${STEPS[step].past}`);
  }

  // Confirm leads to the open question about the customer.
  const nextStep = asksWho ? "CONFIRMED" : step;
  // One main button: what the order needs next. On a computer the return is the main button of the payment card.
  const mainDialog: OrderDialog | null = facts.feeBlocks && can.fee ? "fee" : closed && can.payment ? "payment" : phone && facts.returnIsNext ? "refund" : null;
  const mainButton = mainDialog === "fee" ? <AdminButton kind="main" onClick={() => open("fee")}>Set delivery fee</AdminButton>
    : mainDialog === "payment" ? <AdminButton kind="main" icon={<HandCoins aria-hidden="true" />} onClick={() => open("payment")}>Take payment</AdminButton>
    : mainDialog === "refund" ? <AdminButton kind="main" icon={<Undo2 aria-hidden="true" />} onClick={() => open("refund")}>Return {orderMoney(facts.heldCents!)}</AdminButton>
    : canTransition && nextStep ? <AdminButton kind="main" icon={<OrderStatusIcon status={nextStep} />} saving={saving === "status" && !dialog} aria-disabled={outdated === "loading" || undefined} onClick={takeStep}>{STEPS[nextStep].one}</AdminButton>
    : closed && !facts.endedWithoutHandover ? <AdminButtonLink href="/admin/orders">Back to orders</AdminButtonLink>
    : null;
  const nobodyHome = canTransition && order.status === "OUT_FOR_DELIVERY" && <AdminButton icon={!phone && <UserX aria-hidden="true" />} saving={saving === "delivery-exception" && !dialog} aria-disabled={outdated === "loading" || undefined} onClick={() => void send({ kind: "delivery-exception", payload: NOBODY_HOME }, "Nobody home is recorded. The order is still on its way.")}>Nobody home</AdminButton>;

  const icon = (Icon: typeof Ban) => <Icon aria-hidden="true" className="h-4 w-4" />;
  const offer = (kind: OrderDialog, label: string, Icon: typeof Ban, danger = false): ActionMenuItem[] => can[kind] && mainDialog !== kind ? [{ id: kind, label, icon: icon(Icon), danger, onClick: () => open(kind) }] : [];
  const more: ActionMenuItem[] = [
    // The payment card has these on a computer.
    ...(phone ? [...offer("fee", "Set delivery fee", Truck), ...offer("payment", "Take payment", HandCoins)] : []),
    ...offer("price", "Change price", Tag),
    ...(facts.endedWithoutHandover || facts.toReturnCents > 0 ? [] : offer("refund", facts.refundWindow.open ? "Return money" : "Return money late", Undo2)),
    ...offer("problem", "Delivery problem", TriangleAlert),
    ...(closed ? [] : [{ id: "print", label: "Print slip", icon: icon(Printer), onClick: () => setPrinting(true) }]),
    { id: "copy", label: "Copy order number", icon: icon(Copy), onClick: () => copyToClipboard(order.publicReference) },
    ...(phone && canReadCustomers && order.customerId ? [{ id: "profile", label: "Open customer", icon: icon(User), onClick: () => router.push(`/admin/customers/${order.customerId}`) }] : []),
    // The customer card has it on a computer.
    ...(phone ? offer("customer", "Change customer", ArrowRightLeft) : []),
    ...offer("cancel", "Cancel order", Ban, true),
    ...offer("delete", "Delete for good", Trash2, true),
  ];
  const editHref = `/admin/orders/${order.id}/edit?from=${encodeURIComponent(`/admin/orders/${order.id}`)}`;
  const editLabel = orderEditLabel(order.status);

  const progress = <OrderProgress detail={detail} facts={facts} phone={phone} />;
  const customer = <CustomerCard detail={detail} canReadCustomers={canReadCustomers} phone={phone} onChange={can.customer ? () => open("customer") : undefined} />;
  const message = <MessageCard detail={detail} />;
  const berries = <BerriesCard detail={detail} products={products} source={cameInBy(order, sources)} phone={phone} />;
  const payment = <PaymentCard detail={detail} facts={facts} phone={phone} mainDialog={mainDialog} onOpen={open} />;
  const link = <CustomerLinkCard detail={detail} row={facts.row} access={{ canUpdate, canCreateReviews, canReadCustomers }} onLink={(customerLink) => setDetail((current) => ({ ...current, customerLink }))} onChanged={() => void reload().catch(() => undefined)} onAddAnswer={() => setAnswering(true)} />;
  const notes = <NotesCard detail={detail} canUpdate={canUpdate} saving={saving === "notes"} failure={failure?.kind === "notes" ? failure : null} onAdd={(body) => send({ kind: "notes", payload: { body } }, "Note added")} />;

  return (
    <>
      <main className="ui-order-page ui-order-detail" data-bar={(phone && Boolean(mainButton || nobodyHome)) || undefined}>
        <AdminHeading><span className="ui-order-number">{order.publicReference}</span><TestOrderMark order={order} />{!phone && <OrderStatusBadge status={order.status} />}</AdminHeading>
        <AdminHeaderActions>
          {canUpdate && (phone
            ? <AdminButtonLink kind="quiet" className="ui-button-icon" href={editHref} aria-label={editLabel} title={editLabel} icon={<Pencil aria-hidden="true" />} />
            : <AdminButtonLink href={editHref} icon={<Pencil aria-hidden="true" />}>{closed ? editLabel : "Edit"}</AdminButtonLink>)}
          {!phone && nobodyHome}
          {phone
            ? <AdminRowActionMenu compact="header" label="More actions" items={more} onOpenInstead={() => open("more")} />
            : <AdminRowActionMenu compact="header" label="More actions" items={more} />}
          {!phone && mainButton}
        </AdminHeaderActions>

        {failure && !dialog && failure.kind !== "notes" && <AdminNote kind="partial-failure" title={failure.title} text={failure.text} onClose={() => setFailure(null)} />}
        {facts.asksCancel && <AdminNote kind="blocking-warning" title={`${firstName(order.customerName)} ${WHY_CANCEL[order.fulfillmentMethod]}.`} text={`Asked on the order’s page to cancel, ${orderMoment(order.cancelAskedAt!, { dated: true })}.${order.isTest ? "" : " The berries stay reserved until you decide."}`}
          action={can.keep && <div className="ui-order-asks"><AdminButton onClick={() => open("cancel")}>Cancel order</AdminButton><AdminButton onClick={() => open("keep")}>Keep the order</AdminButton></div>} />}
        <WhoIsOrdering detail={detail} box={question} canChangeCustomers={canChangeCustomers} saving={saving !== null} onNewOwner={() => open("newOwner")} onAnswer={(answer, done) => void send({ kind: "customer-identity", payload: { expectedVersion: order.version, answer } }, done)} />
        {facts.feeBlocks && <AdminNote kind="blocking-warning" title={canUpdate ? "Set the delivery fee first." : "The delivery fee is missing."} text={closed ? "The order takes no payment before its total is known." : "The order can leave when its total is known."} />}
        {canTransition && step === "CONFIRMED" && facts.waitingMinutes !== null && !facts.asksCancel && <AdminNote kind="blocking-warning" title={`Waiting for ${waitingFor(facts.waitingMinutes)}.`} text="Contact the customer and confirm the order, or cancel it under More." />}
        {!canTransition && !canUpdate && <AdminNote kind="information" id="orders-view-only" title="You can look, but not change orders." text={`Ask an admin for the permission “${permissionLabel("orders.transition")}”.`} />}

        {progress}
        {phone ? <>{customer}{message}{berries}{payment}{link}{notes}</> : <div className="ui-order-columns"><div>{message}{berries}{notes}</div><div>{payment}{link}{customer}</div></div>}
        {phone && (mainButton || nobodyHome) && <div className="ui-order-bar">{nobodyHome}{mainButton}</div>}
      </main>

      {dialog?.kind === "more" && <MorePanel items={more} publicReference={order.publicReference} onClose={() => setOpened(null)} />}
      {dialog && dialog.kind !== "more" && <OrderDialogs key={dialog.retryKey} kind={dialog.kind} detail={detail} facts={facts} capabilities={capabilities} retryKey={dialog.retryKey} saving={saving !== null} failure={failure} onSend={(request, done) => void send(request, done)} onClose={() => { setOpened(null); setFailure(null); }} />}
      {answering && <AddReviewDialog sources={sources} answer={{ order, language: order.locale }} onClose={() => setAnswering(false)} onSaved={() => {
        setAnswering(false);
        showAdminToast("Review added. It waits under To decide.");
        window.dispatchEvent(new Event("metsanilo:reviews-updated"));
        void reload().catch(() => undefined);
      }} />}
      {printing && <BatchPackingSlip orders={[facts.row]} date={order.fulfillmentDate} onClose={() => setPrinting(false)} />}
    </>
  );
}

/** The More menu on a phone. */
function MorePanel({ items, publicReference, onClose }: { items: ActionMenuItem[]; publicReference: string; onClose: () => void }) {
  return <AdminDialog title="More actions" description={publicReference} onClose={onClose} onSubmit={() => {}}>
    <ul className="ui-order-more">{items.map((item) => <li key={item.id} data-danger={item.danger || undefined}><button type="button" onClick={() => { onClose(); item.onClick(); }}>{item.icon}{item.label}</button></li>)}</ul>
  </AdminDialog>;
}
