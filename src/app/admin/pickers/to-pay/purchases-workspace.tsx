"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CircleCheck, CircleX, Download, FileQuestion, Plus } from "lucide-react";
import { PURCHASE_VIEWS, levelCents, type PurchaseView } from "@/domain/berry-purchase-values";
import type { BerryPurchase, listBerryPurchases } from "@/domain/berry-purchases";
import { PAYMENT_METHOD_NAMES } from "@/domain/payment-method-names";
import { formatEuros } from "@/lib/format";
import { orderLitres, orderMoment, orderMoney } from "../../orders/list/order-presentation";
import { formatAdminQueryError } from "../../shared/admin-query-result";
import { shopToday } from "../../shared/shop-location";
import { useAdminListAddress, useAdminListData, useOpenRecord, type AdminListAddress } from "../../shared/use-admin-list";
import { AdminBadge, AdminButton, AdminProductName } from "../../ui/admin-controls";
import { AdminHeaderActions } from "../../ui/admin-header-actions";
import { AdminList, AdminListPreview, AdminListState, usePhone, type AdminListColumn } from "../../ui/admin-list";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { AdminRowActionMenu, type ActionMenuItem } from "../../ui/admin-row-action-menu";
import { adminRequest } from "../../shared/admin-response";
import { CancelPurchaseDialog, litresWords, NewPurchaseDialog, PayPurchaseDialog, PURCHASE_FORM_PATH, purchasePath, type PurchaseForm } from "../purchase-dialogs";
import { tripDay, tripUrl } from "../trips/trip-model";
import { DownloadPurchasesDialog } from "./download-purchases";
import { OLD_PURCHASES_PATH, OldPurchasesDialog, oldPurchasesDeleted, OldPurchasesNote, type OldPurchases } from "./old-purchases";

/** Who the shop owes for berries, what it paid, and wrong records (#1191). */

type PurchasePage = Awaited<ReturnType<typeof listBerryPurchases>>;
type Address = AdminListAddress<PurchaseView, "berry">;
const ADDRESS = { views: PURCHASE_VIEWS, filters: { berry: /^[\w-]{1,100}$/ } };

function requestPath({ view, q, filters, page, pageSize }: Address) {
  const values: Record<string, string> = { view, q: q.trim(), berry: filters.berry, page: page > 1 ? String(page) : "", pageSize: String(pageSize) };
  return `/api/admin/berry-purchases?${new URLSearchParams(Object.entries(values).filter(([, value]) => value))}`;
}

const EMPTY: Record<PurchaseView, { title: string; text: string; done?: boolean }> = {
  to_pay: { title: "Nobody is waiting for money", text: "Litres you record appear here until you mark them as paid.", done: true },
  paid: { title: "Nothing is paid yet", text: "Purchases you mark as paid are kept in this list." },
  cancelled: { title: "No record is cancelled", text: "Wrong records you cancel are kept in this list." },
};
const SUM_WORDS: Record<PurchaseView, string> = { to_pay: "to pay", paid: "paid", cancelled: "cancelled" };

const allMl = ({ cleanMl, needsCleaningMl }: BerryPurchase) => cleanMl + needsCleaningMl;
/** With the year when it is not this year's: unpaid and cancelled records can be old. */
const day = (date: string) => `${tripDay(date)}${date.slice(0, 4) === shopToday().slice(0, 4) ? "" : ` ${date.slice(0, 4)}`}`;

function PaymentState({ purchase }: { purchase: BerryPurchase }) {
  if (purchase.cancelledAt) return <AdminBadge tone="neutral" icon={<CircleX aria-hidden="true" />}>Cancelled</AdminBadge>;
  if (purchase.paidMethod) return <AdminBadge tone="good" icon={<CircleCheck aria-hidden="true" />}>Paid, {PAYMENT_METHOD_NAMES[purchase.paidMethod]}</AdminBadge>;
  return <strong className="ui-purchase-due">{orderMoney(purchase.totalCents)} due</strong>;
}

type Dialog = { kind: "download" } | { kind: "old" } | { kind: "new"; form: PurchaseForm } | { kind: "pay" | "cancel"; purchase: BerryPurchase };

export function PurchasesWorkspace({ canOpenTrips }: { canOpenTrips: boolean }) {
  const router = useRouter();
  const phone = usePhone();
  const [address, change] = useAdminListAddress(ADDRESS);
  const list = useAdminListData<PurchasePage>(requestPath(address), "purchases-list", "Purchases");
  const row = list.data?.items.find(({ id }) => id === address.open);
  // A link can name a purchase on another page or in another view.
  const detail = useAdminListData<BerryPurchase>(address.open && list.data && !row ? purchasePath(address.open) : null, "purchase-detail", "The purchase");
  const purchase = useOpenRecord(row ?? detail.data, address.open, detail.failure !== null);
  // When it does not load, the list works without the note.
  const old = useAdminListData<OldPurchases>(OLD_PURCHASES_PATH, "purchases-old", "Old purchases");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [opening, setOpening] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const summary = list.latest?.summary;
  const missing = detail.failure?.code === "NOT_FOUND";

  const close = () => change({ open: "" });
  const reload = () => { list.reload(); detail.reload(); old.reload(); window.dispatchEvent(new Event("metsanilo:pickers-updated")); };
  const saved = () => { setDialog(null); reload(); };

  const loadForm = () => adminRequest<PurchaseForm>(PURCHASE_FORM_PATH, { cache: "no-store" });
  async function openNew() {
    if (opening) return;
    setOpening(true);
    setFailure(null);
    try { setDialog({ kind: "new", form: await loadForm() }); } catch { setFailure("Check your connection, then try again."); } finally { setOpening(false); }
  }

  /** After somebody else's change: the dialog goes on with the record as it is now, or closes when it no longer applies. */
  async function loadLatest() {
    if (!dialog || dialog.kind === "download" || dialog.kind === "old") return;
    if (dialog.kind === "new") return setDialog({ kind: "new", form: await loadForm() });
    const latest = await adminRequest<BerryPurchase>(purchasePath(dialog.purchase.id));
    setDialog(latest.cancelledAt || (dialog.kind === "pay" && latest.paidMethod) ? null : { ...dialog, purchase: latest });
    reload();
  }

  const menuItems = (item: BerryPurchase, { inPreview = false } = {}): ActionMenuItem[] => [
    ...(inPreview ? [] : [{ id: "open", label: "Open", onClick: () => change({ open: item.id }) }]),
    // The preview has it as its own button.
    ...(!item.cancelledAt && !item.paidMethod && !inPreview ? [{ id: "pay", label: "Mark as paid", onClick: () => setDialog({ kind: "pay", purchase: item }) }] : []),
    ...(canOpenTrips && item.tripId ? [{ id: "trip", label: "Open the trip", onClick: () => router.push(tripUrl(item.tripId!)) }] : []),
    ...(!item.cancelledAt ? [{ id: "cancel", label: "Cancel the record", danger: true, onClick: () => setDialog({ kind: "cancel", purchase: item }) }] : []),
  ];

  const columns: Array<AdminListColumn<BerryPurchase>> = [
    { id: "picker", label: "Picker", width: "18%", cell: (item) => <strong>{item.sellerName}</strong> },
    { id: "berries", label: "Berries", width: "18%", cell: (item) => <AdminProductName color={item.color} amount={orderLitres(allMl(item))}>{item.berry}</AdminProductName> },
    { id: "quality", label: "Quality", wide: true, cell: litresWords },
    { id: "day", label: "Day", width: "13%", cell: (item) => <>{day(item.businessDate)}<small className="ui-purchase-under">{item.number}</small></> },
    { id: "payment", label: "Payment", width: "20%", cell: (item) => <><PaymentState purchase={item} />{item.cancelReason && <small className="ui-purchase-under">{item.cancelReason}</small>}</> },
    { id: "more", label: "", width: "52px", align: "right", cell: (item) => { const items = menuItems(item); return <AdminRowActionMenu compact="row" label={`More actions for ${item.sellerName}, ${item.number}`} items={items} />; } },
  ];
  const thisYear = Number(shopToday().slice(0, 4));
  const years = [...new Set([thisYear, ...(list.latest?.years ?? [])])].sort((a, b) => b - a);
  const newButton = <AdminButton onClick={() => void openNew()}>New purchase</AdminButton>;

  return (
    <main className="contents">
      <AdminHeaderActions>
        {phone
          ? <AdminRowActionMenu compact="header" label="More actions" items={[{ id: "download", label: "Download list", onClick: () => setDialog({ kind: "download" }) }]} />
          : <AdminButton icon={<Download aria-hidden="true" />} onClick={() => setDialog({ kind: "download" })}>Download list</AdminButton>}
        <AdminButton kind="main" className="ui-header-new" icon={<Plus aria-hidden="true" />} aria-busy={opening || undefined} onClick={() => void openNew()}><span>New<span> purchase</span></span></AdminButton>
      </AdminHeaderActions>
      <AdminList
        one="purchase"
        many="purchases"
        views={[
          { id: "to_pay", label: "To pay", count: summary?.toPay },
          { id: "paid", label: "Paid", count: summary?.paid },
          { id: "cancelled", label: "Cancelled", count: summary?.cancelled },
        ]}
        view={address.view}
        search={{ label: "Name of the picker", value: address.q }}
        filters={[{ name: "berry", label: "Berry", value: address.filters.berry, options: (list.latest?.berries ?? []).map(({ id, name }) => ({ value: id, label: name })) }]}
        rows={list.data?.items ?? null}
        total={list.data?.total ?? 0}
        page={address.page}
        pageSize={address.pageSize}
        failure={list.failure}
        sum={!phone && address.view !== "cancelled" && list.data && <><strong>{orderMoney(list.data.totalCents)}</strong> {SUM_WORDS[address.view]}</>}
        onRetry={list.retry}
        onChange={change}
        rowId={({ id }) => id}
        columns={columns}
        phoneRow={(item) => <span className="ui-purchase-phone-row">
          <span><strong>{item.sellerName}</strong><PaymentState purchase={item} /></span>
          <span><AdminProductName color={item.color} amount={orderLitres(allMl(item))}>{item.berry}</AdminProductName><small>{day(item.businessDate)}</small></span>
        </span>}
        empty={{ ...EMPTY[address.view], action: address.view === "to_pay" ? newButton : <AdminButton onClick={() => change({ view: "to_pay" })}>See who to pay</AdminButton> }}
        notice={<>
          {failure && <AdminNote kind="partial-failure" title="The form did not open." text={failure} onClose={() => setFailure(null)} />}
          {!!old.latest?.count && <OldPurchasesNote old={old.latest} onOpen={() => setDialog({ kind: "old" })} />}
        </>}
        openId={address.open}
        preview={address.open && (purchase
          ? <PurchasePreview purchase={purchase} menu={menuItems(purchase, { inPreview: true })} onPay={() => setDialog({ kind: "pay", purchase })} onClose={close} />
          : detail.failure && <AdminListPreview id={address.open} title="Purchase" onClose={close}>
            <AdminListState icon={<FileQuestion aria-hidden="true" />} title={missing ? "This purchase does not exist" : "The purchase did not load"} text={missing ? "The link may be wrong." : formatAdminQueryError(detail.failure, "The purchase did not load")}>{missing ? <AdminButton onClick={close}>Back to the list</AdminButton> : <AdminButton kind="main" onClick={detail.retry}>Try again</AdminButton>}</AdminListState>
          </AdminListPreview>)}
      />
      {dialog?.kind === "download" && <DownloadPurchasesDialog years={years} onClose={() => setDialog(null)} />}
      {dialog?.kind === "old" && old.latest && <OldPurchasesDialog old={old.latest} onClose={() => setDialog(null)} onFailed={reload} onDone={(deleted) => {
        // The open record may be one of them.
        close();
        showAdminToast(oldPurchasesDeleted(deleted));
        saved();
      }} />}
      {dialog?.kind === "new" && <NewPurchaseDialog form={dialog.form} onClose={() => setDialog(null)} onLoadLatest={loadLatest} onSaved={saved} />}
      {dialog?.kind === "pay" && <PayPurchaseDialog key={dialog.purchase.version} purchase={dialog.purchase} today={shopToday()} onClose={() => setDialog(null)} onLoadLatest={loadLatest} onSaved={saved} />}
      {dialog?.kind === "cancel" && <CancelPurchaseDialog purchase={dialog.purchase} onClose={() => setDialog(null)} onLoadLatest={loadLatest} onSaved={saved} />}
    </main>
  );
}

/** Everything the record says, as the shop's own voucher. */
function PurchasePreview({ purchase, menu, onPay, onClose }: { purchase: BerryPurchase; menu: ActionMenuItem[]; onPay: () => void; onClose: () => void }) {
  const { cleanMl, needsCleaningMl, cleanPriceCents, needsCleaningPriceCents } = purchase;
  const level = (ml: number, price: number) => `${orderLitres(ml)} × ${formatEuros(price, "fi")} = ${orderMoney(levelCents(ml, price))}`;
  const rows: Array<[string, string]> = [
    ["Number", purchase.number],
    ["Berry", purchase.berry],
    ["Day", day(purchase.businessDate)],
    ["Trip", purchase.tripId ? "Yes" : "Without a trip"],
    ...(cleanMl ? [["Clean", level(cleanMl, cleanPriceCents)] as [string, string]] : []),
    ...(needsCleaningMl ? [["Needs cleaning", level(needsCleaningMl, needsCleaningPriceCents ?? 0)] as [string, string]] : []),
    ["Sum", orderMoney(purchase.totalCents)],
    ["Checked and recorded by", `${purchase.recordedBy ?? "Unknown"}, ${orderMoment(purchase.createdAt)}`],
    ...(purchase.paidMethod ? [["Paid with", PAYMENT_METHOD_NAMES[purchase.paidMethod]], ["Paid on", day(purchase.paidOn!)], ["Marked as paid by", purchase.paidBy ?? "Unknown"]] as Array<[string, string]> : []),
    ...(purchase.cancelledAt ? [["Cancelled by", `${purchase.cancelledBy ?? "Unknown"}, ${orderMoment(purchase.cancelledAt)}`], ["Why", purchase.cancelReason ?? ""]] as Array<[string, string]> : []),
  ];
  return <AdminListPreview id={purchase.id} title={purchase.sellerName} badge={<PaymentState purchase={purchase} />} menu={menu.length > 0 && <AdminRowActionMenu compact="row" label={`More actions for ${purchase.sellerName}, ${purchase.number}`} items={menu} />} onClose={onClose}
    actions={!purchase.cancelledAt && !purchase.paidMethod && <AdminButton kind="main" onClick={onPay}>Mark as paid</AdminButton>}>
    <dl className="ui-purchase-facts">{rows.map(([label, text]) => <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}</dl>
  </AdminListPreview>;
}
