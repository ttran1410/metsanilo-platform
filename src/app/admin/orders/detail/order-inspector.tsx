"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, ExternalLink, MessageSquare, Pencil, Phone, Share2, X } from "lucide-react";
import { AdminLoadingState, AdminNotice, AdminStatusBadge, formatAdminMoney } from "../../presentation";
import { NOTHING_OWED_LABEL, orderEditLabel } from "./order-detail-capabilities";
import { isCapacityReleasingStatus } from "@/domain/order-transitions";
import { OrderActionBar } from "./order-action-bar";
import { IconCopy } from "../../ui/admin-row-action-menu";
import { fetchOrderDetail, type OrderDetail, type OrderDetailOrder } from "./order-detail-query";
import { useOrderInspectorActions } from "./use-order-inspector-actions";

type Order = OrderDetailOrder;
type Detail = OrderDetail;

export function OrderInspector({ order, canTransition, canUpdate, onClose, onPrevious, onNext, onOrderUpdated }: {
  order: Order;
  canTransition: boolean;
  canUpdate: boolean;
  onClose: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  onOrderUpdated: (order: Order) => void;
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const closeRef = useRef<HTMLButtonElement>(null);

  async function load(signal?: AbortSignal) {
    setError("");
    try { setDetail(await fetchOrderDetail(order.id, signal)); }
    catch (error) { if (!(error instanceof DOMException && error.name === "AbortError")) setError(error instanceof Error ? error.message : "Order details unavailable."); }
  }

  useEffect(() => {
    const controller = new AbortController();
    const initial = window.setTimeout(() => {
      setDetail(null);
      setNotice("");
      void load(controller.signal);
      closeRef.current?.focus();
    }, 0);
    return () => { window.clearTimeout(initial); controller.abort(); };
  // The order id intentionally owns the inspector lifecycle.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id]);

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key.toLowerCase() === "e" && canTransition && !isTyping(event.target)) {
        event.preventDefault();
        document.querySelector<HTMLButtonElement>(".order-inspector .order-action-bar button")?.click();
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [canTransition, detail, onClose, order]);
  const actions = useOrderInspectorActions({ order, detailOrder: detail?.order, reload: () => load(), onOrderUpdated });
  const actionError = actions.error || error;
  const actionNotice = actions.notice || notice;

  const [copied, setCopied] = useState<string | null>(null);

  function copyText(value: string, label: string) {
    if (!value) return;
    void navigator.clipboard.writeText(value);
    setCopied(label);
    window.setTimeout(() => setCopied(null), 2000);
  }

  const current = detail?.order ?? order;

  return <div className="order-inspector-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <aside className="order-inspector" role="dialog" aria-modal="true" aria-labelledby="order-inspector-title">
      <header className="order-inspector-header">
        <div>
          <p className="eyebrow">QUICK INSPECT</p>
          <div className="flex items-center gap-2">
            <h2 id="order-inspector-title" className="ops-tabular">{order.publicReference}</h2>
            <button
              type="button"
              className="p-1 rounded hover:bg-slate-200/80 text-slate-400 hover:text-slate-700 transition-colors inline-flex items-center justify-center cursor-pointer"
              onClick={() => copyText(order.publicReference, "Ref")}
              title="Copy Order Reference"
            >
              <IconCopy className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="order-inspector-nav">
          {canUpdate && (
            <a
              className="btn btn-secondary text-xs py-1 px-2.5"
              href={`/admin/orders/${order.id}/edit?from=${encodeURIComponent(typeof window !== "undefined" ? window.location.href : `/admin/orders`)}`}
            >
              <Pencil aria-hidden="true" />{orderEditLabel(current.status)}
            </a>
          )}
          <button type="button" onClick={onPrevious} disabled={!onPrevious} aria-label="Previous order"><ChevronUp aria-hidden="true" /></button>
          <button type="button" onClick={onNext} disabled={!onNext} aria-label="Next order"><ChevronDown aria-hidden="true" /></button>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Close inspector"><X aria-hidden="true" /></button>
        </div>
      </header>
      {actionError && <AdminNotice tone="error" live>{actionError}</AdminNotice>}
      {actionNotice && <AdminNotice tone="success" live>{actionNotice}</AdminNotice>}
      {copied && <AdminNotice tone="success" live>Copied {copied} to clipboard.</AdminNotice>}
      {!detail ? <AdminLoadingState label="Loading order…" /> : <div className="order-inspector-body">
        <div className="order-inspector-status"><AdminStatusBadge status={current.status} /><span>{current.fulfillmentDate} · {current.fulfillmentMethod}</span></div>
        <dl className="order-inspector-facts">
          <div>
            <dt>Customer</dt>
            <dd>
              <strong>{current.customerName}</strong>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span>{current.mobile ?? "No phone"}</span>
                {current.mobile && (
                  <button
                    type="button"
                    className="p-1 rounded hover:bg-slate-200/80 text-slate-400 hover:text-slate-700 transition-colors inline-flex items-center justify-center cursor-pointer"
                    onClick={() => copyText(current.mobile!, "Phone")}
                    title="Copy Phone Number"
                  >
                    <IconCopy className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </dd>
          </div>
          <div><dt>Order</dt><dd><strong>{current.productNameFi} · {current.packageLabelFi}</strong><span>{current.quantity} × {current.volumeMl / 1000} L</span></dd></div>
          <div><dt>Payment</dt><dd><strong>{formatAdminMoney(current.finalTotalCents)}</strong>{detail.paymentSummary && <span>{!isCapacityReleasingStatus(current.status) ? `${detail.paymentSummary.status} · ${formatAdminMoney(detail.paymentSummary.outstandingCents)} outstanding` : detail.paymentSummary.status === "UNPAID" ? NOTHING_OWED_LABEL : detail.paymentSummary.status}</span>}</dd></div>
          {current.fulfillmentMethod === "DELIVERY" && <div>
            <dt>Delivery</dt>
            <dd>
              <div className="flex items-center justify-between">
                <strong>{current.streetAddress || "Address missing"}</strong>
                {current.streetAddress && (
                  <button
                    type="button"
                    className="p-1 rounded hover:bg-slate-200/80 text-slate-400 hover:text-slate-700 transition-colors inline-flex items-center justify-center cursor-pointer"
                    onClick={() => copyText(`${current.streetAddress}, ${current.postalCode ?? ""} ${current.city ?? ""}`.trim(), "Address")}
                    title="Copy Full Address"
                  >
                    <IconCopy className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <span>{[current.postalCode, current.city].filter(Boolean).join(" ") || "Postal code or city missing"} · Fee {formatAdminMoney(current.deliveryFeeCents)}</span>
            </dd>
          </div>}
        </dl>
        <div className="order-inspector-contact">
          {current.mobile && (
            <>
              <a className="btn btn-secondary flex items-center justify-center gap-1.5" href={`tel:${current.mobile}`}>
                <Phone className="w-3.5 h-3.5" />
                <span>Call</span>
              </a>
              <a className="btn btn-secondary flex items-center justify-center gap-1.5" href={`sms:${current.mobile}`}>
                <MessageSquare className="w-3.5 h-3.5" />
                <span>SMS</span>
              </a>
              <a className="btn btn-secondary flex items-center justify-center gap-1.5" href={`https://wa.me/${current.mobile.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">
                <Share2 className="w-3.5 h-3.5" />
                <span>WhatsApp</span>
              </a>
            </>
          )}
          {current.facebookProfile && (
            <a className="btn btn-secondary font-semibold text-blue-700 flex items-center justify-center gap-1.5" href={current.facebookProfile.startsWith("http") ? current.facebookProfile : `https://facebook.com/${current.facebookProfile.replace(/^@/, "")}`} target="_blank" rel="noreferrer">
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Facebook</span>
            </a>
          )}
        </div>
        {canTransition && <section className="order-inspector-primary"><span>Allowed next actions</span><OrderActionBar order={{ ...current, pendingIdentityReview: detail ? Boolean(detail.identityReview) : order.pendingIdentityReview }} compact confirmAll onTransition={(next, reason) => actions.transition(next, reason)} /></section>}
        {canUpdate && <form className="order-inspector-note" onSubmit={(event) => void actions.addNote(event)}><label className="field"><span>Add internal note</span><textarea name="body" rows={2} required /></label><button className="btn btn-secondary" disabled={actions.busy}>Add note</button></form>}
        <section><div className="section-inline-heading"><div><p className="admin-section-kicker">Recent activity</p><h3>Audit trail</h3></div></div><div className="order-inspector-activity">{detail.audit.slice(0, 5).map((event) => <div key={event.id}><strong>{event.action.replace("order.", "").replaceAll("_", " ")}</strong><small>{event.actor} · {new Date(event.createdAt).toLocaleString("fi-FI")}</small></div>)}{detail.audit.length === 0 && <p>No activity recorded.</p>}</div></section>
      </div>}
      <footer className="order-inspector-footer">
        <div className="flex items-center gap-2">
          {canUpdate && (
            <a
              className="btn"
              href={`/admin/orders/${order.id}/edit?from=${encodeURIComponent(typeof window !== "undefined" ? window.location.href : `/admin/orders`)}`}
            >
              <Pencil aria-hidden="true" />{orderEditLabel(current.status)}
            </a>
          )}
          <a className="btn btn-secondary" href={`/admin/orders/${order.id}`}>
            Open full detail<ExternalLink aria-hidden="true" />
          </a>
        </div>
        <span>Esc closes · ↑/↓ moves</span>
      </footer>

    </aside>
  </div>;
}

function isTyping(target: EventTarget | null) {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
}
