"use client";

import { useState } from "react";
import { FileQuestion, Plus } from "lucide-react";
import type { WaitingListView } from "@/domain/waiting-list-values";
import { formatPhone, isLandline } from "@/domain/phone-number";
import { permissionLabel } from "@/lib/permissions";
import { copyToClipboard } from "../orders/detail/order-cards";
import type { FormProduct } from "../orders/form/order-form-model";
import { orderDay, type ProductLabel } from "../orders/list/order-presentation";
import { formatAdminQueryError } from "../shared/admin-query-result";
import { useAdminListAddress, useAdminListData, useOpenRecord } from "../shared/use-admin-list";
import { AdminButton } from "../ui/admin-controls";
import { AdminHeaderActions } from "../ui/admin-header-actions";
import { AdminList, AdminListPreview, AdminListState, type AdminListColumn } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { AdminRowActionMenu, type ActionMenuItem } from "../ui/admin-row-action-menu";
import { AddDialog, DeleteDialog, WriteDialog } from "./waiting-dialogs";
import { changeLink, changePlace, placeFailure, placePath, type AskedVia, type Place, type PlaceFailure } from "./waiting-list-requests";
import { askedHow, canPutBack, firstName, ordinal, PlaceBadge, PlaceBerries, placeDay, VIA, type WaitingPermissions } from "./waiting-presentation";
import { WaitingPreview } from "./waiting-preview";
import { WAITING_LIST_ADDRESS, waitingListRequestPath } from "./url-state";
import "../customers/customers.css";
import "./waiting-list.css";

type WaitingPage = { items: Place[]; total: number; summary: Record<WaitingListView, number> };

const EMPTY: Record<WaitingListView, { title: string; text: string; done?: boolean }> = {
  to_contact: { title: "Nobody to contact", text: "When litres come free for somebody in line, they appear here, and the number shows in the menu.", done: true },
  contacted: { title: "Nobody to hear from", text: "People you have asked wait here for their answer." },
  waiting: { title: "Nobody is waiting", text: "People who want a full day or any new day appear here. Add somebody who called with “Add to the list”." },
  archive: { title: "The Archive is empty", text: "Places that ended stay here for 7 days, then they are deleted." },
};

type Step = "NO_ANSWER" | "KEEP_WAITING" | "ARCHIVE" | "PUT_BACK";
const DONE: Record<Step, (name: string) => string> = { NO_ANSWER: (name) => `${name}: no answer`, KEEP_WAITING: (name) => `${name} is waiting again`, ARCHIVE: (name) => `${name} is in the Archive`, PUT_BACK: (name) => `${name} is back in line` };
/** What Undo does after a step. */
const UNDO: Partial<Record<Step, Step>> = { ARCHIVE: "PUT_BACK" };

export function WaitingListWorkspace({ products, formProducts, permissions, offInShop }: { products: ProductLabel[]; formProducts: FormProduct[]; permissions: WaitingPermissions; /** “Waiting list” is not ticked in Settings. */ offInShop: boolean }) {
  const { canWrite } = permissions;
  const [address, change] = useAdminListAddress(WAITING_LIST_ADDRESS);
  const list = useAdminListData<WaitingPage>(waitingListRequestPath(address), "waiting-list", "The waiting list");
  const row = list.data?.items.find(({ id }) => id === address.open);
  // A link can name a place in another view.
  const detail = useAdminListData<Place>(address.open && list.data && !row ? placePath(address.open) : null, "waiting-place", "The place in line");
  const place = useOpenRecord(row ?? detail.data, address.open, detail.failure !== null);
  const [writing, setWriting] = useState<{ place: Place; otherDay: boolean } | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<Place | null>(null);
  const [failure, setFailure] = useState<(PlaceFailure & { id: string }) | null>(null);
  const [busy, setBusy] = useState<{ id: string; step: string } | null>(null);
  const summary = list.latest?.summary;
  const missing = detail.failure?.code === "NOT_FOUND";

  const reload = () => { list.reload(); detail.reload(); window.dispatchEvent(new Event("metsanilo:waiting-list-updated")); };
  const close = () => change({ open: "" });
  /** Shows the place wherever it is now. */
  const openAnywhere = (target: Place) => { setFailure(null); change({ view: target.view, q: "", filters: { productId: "" }, open: target.id }); };

  async function run(target: Place, action: Step | "ASKED", extra: { via?: AskedVia; otherDay?: boolean } = {}) {
    setBusy({ id: target.id, step: action });
    setFailure(null);
    try {
      const saved = await changePlace(target, action, extra);
      const name = firstName(target.name);
      // Keep waiting would also take back an earlier question, so a person contacted before gets no Undo.
      const undo = action === "ASKED" ? (target.askedAt || target.noAnswerAt ? undefined : "KEEP_WAITING") : UNDO[action];
      showAdminToast(action === "ASKED" ? `Saved: ${name} was asked` : DONE[action](name), undo && { label: "Undo", onClick: () => void run(saved, undo) });
    } catch (error) {
      setFailure({ ...placeFailure(error, action === "ASKED" ? "Not saved as asked." : "Not saved."), id: target.id });
      if (address.open !== target.id) change({ open: target.id });
    } finally {
      setBusy(null);
      reload();
    }
  }

  /** Whether the conversation is the same person's (#1207). Undo takes back the person's own answer. */
  async function link(target: Place, action: "LINK" | "REFUSE_LINK" | "UNLINK" | "UNDO_LINK", conversationId?: string) {
    setBusy({ id: target.id, step: action });
    setFailure(null);
    try {
      const saved = await changeLink(target, action, conversationId);
      const undo = { label: "Undo", onClick: () => void link(saved, "UNDO_LINK") };
      showAdminToast({ LINK: "Linked.", REFUSE_LINK: "Not linked.", UNLINK: "No longer linked.", UNDO_LINK: "Undone" }[action], action === "UNLINK" || action === "REFUSE_LINK" ? undo : undefined);
    } catch (error) {
      setFailure({ ...placeFailure(error, action === "UNDO_LINK" ? "Not undone." : action === "UNLINK" ? "Not unlinked." : "Not saved."), id: target.id });
      if (address.open !== target.id) change({ open: target.id });
    } finally {
      setBusy(null);
      reload();
    }
  }

  const menuItems = (item: Place, { inPreview = false } = {}): ActionMenuItem[] => {
    const open = item.view !== "archive";
    return [
      ...(inPreview ? [] : [{ id: "open", label: "Open", onClick: () => openAnywhere(item) }]),
      ...(canWrite && open ? (Object.keys(VIA) as AskedVia[]).filter((via) => via === "PHONE" || !isLandline(item.phone)).map((via) => ({ id: `asked-${via}`, label: `Mark as asked by ${VIA[via].toLowerCase()}`, onClick: () => void run(item, "ASKED", { via, otherDay: item.askedAt ? item.askedOtherDay : item.view === "waiting" }) })) : []),
      ...(canWrite && item.view === "contacted" && !item.noAnswerAt ? [{ id: "keep", label: "Keep waiting", onClick: () => void run(item, "KEEP_WAITING") }] : []),
      ...(canWrite && open && (item.view !== "waiting" || (!inPreview && item.fulfillmentDate)) ? [{ id: "other-day", label: "Offer another day", onClick: () => setWriting({ place: item, otherDay: true }) }] : []),
      { id: "copy", label: "Copy phone number", onClick: () => copyToClipboard(item.phone) },
      ...(canWrite && open && !inPreview ? [{ id: "archive", label: "Archive", onClick: () => void run(item, "ARCHIVE") }] : []),
      ...(canWrite && !inPreview && canPutBack(item) ? [{ id: "put-back", label: "Put back", onClick: () => void run(item, "PUT_BACK") }] : []),
      ...(canWrite && !open && !inPreview ? [{ id: "delete", label: "Delete now", danger: true, onClick: () => setDeleting(item) }] : []),
    ];
  };

  const view = address.view;
  const columns: Array<AdminListColumn<Place>> = [
    { id: "name", label: "Customer", width: "26%", cell: (item) => <><strong>{item.name}</strong><small>{formatPhone(item.phone)}</small></> },
    { id: "berries", label: "Berries", wide: true, cell: (item) => <PlaceBerries place={item} products={products} /> },
    { id: "day", label: view === "to_contact" ? "Free on" : "Day", width: "14%", cell: (item) => item.suggestedDate ? <>{placeDay(item)}<small className="ui-waiting-suggested">Suggested day</small></> : placeDay(item) },
    view === "contacted" ? { id: "how", label: "How", width: "14%", cell: askedHow }
      : view === "archive" ? { id: "deletes", label: "Deleted on", width: "14%", cell: (item) => item.deletesOn ? orderDay(item.deletesOn, { names: false }) : "–" }
      : { id: "place", label: "In line", width: "10%", cell: (item) => item.place ? ordinal(item.place) : "–" },
    { id: "status", label: "Status", width: "176px", cell: (item) => <PlaceBadge place={item} /> },
    { id: "more", label: "", width: "52px", align: "right", cell: (item) => <AdminRowActionMenu compact="row" label={`More actions for ${item.name}`} items={menuItems(item)} /> },
  ];

  return (
    <main className="contents">
      {canWrite && <AdminHeaderActions><AdminButton kind="main" className="ui-header-new" icon={<Plus aria-hidden="true" />} onClick={() => setAdding(true)}><span>Add<span> to the list</span></span></AdminButton></AdminHeaderActions>}
      <AdminList
        one="person"
        many="people"
        views={[
          { id: "to_contact", label: "To contact", count: summary?.to_contact },
          { id: "contacted", label: "Contacted", count: summary?.contacted },
          { id: "waiting", label: "Waiting", count: summary?.waiting },
          { id: "archive", label: "Archive", count: summary?.archive },
        ]}
        view={view}
        search={{ label: "Name or phone", value: address.q }}
        filters={[{ name: "productId", label: "Berry", value: address.filters.productId, options: products.map(({ id, nameEn }) => ({ value: id, label: nameEn })) }]}
        rows={list.data?.items ?? null}
        total={list.data?.total ?? 0}
        page={address.page}
        pageSize={address.pageSize}
        failure={list.failure}
        onRetry={list.retry}
        onChange={change}
        rowId={({ id }) => id}
        columns={columns}
        phoneRow={(item) => <span className="ui-customer-phone-row ui-waiting-phone-row">
          <span><span className="ui-customer-name"><strong>{item.name}</strong></span><small>{item.productName.en} {Math.round(item.wantedMl / 1000)} L, {placeDay(item)}</small></span>
          <span><PlaceBadge place={item} /></span>
        </span>}
        empty={{ ...EMPTY[view], action: view === "to_contact" && summary?.waiting ? <AdminButton onClick={() => change({ view: "waiting" })}>See who is waiting</AdminButton> : view === "waiting" && canWrite ? <AdminButton onClick={() => setAdding(true)}>Add to the list</AdminButton> : undefined }}
        notice={(offInShop || !canWrite || view === "archive") && <>
          {offInShop && <AdminNote kind="information" id="waiting-list-off-in-shop" title="The waiting list is off in the shop." text={canWrite ? "Nobody can join it there. Everybody on this list stays, and you can still add people who call or write. It is turned on in Settings, under Storefront." : "Nobody can join it there. Everybody on this list stays."} />}
          {!canWrite
            ? <AdminNote kind="information" id="waiting-list-view-only" title="You can look, but not change the waiting list." text={`Ask an admin for the permission “${permissionLabel("waiting_list.write")}”.`} />
            : view === "archive" && <p className="ui-field-hint">Everybody here is deleted after 7 days, or when the harvest ends if they had no day. Orders stay.</p>}
        </>}
        openId={address.open}
        preview={address.open && (place
          ? <WaitingPreview place={place} products={products} permissions={permissions} failure={failure?.id === place.id ? failure : null} busy={busy?.id === place.id ? busy.step : null}
            menu={<AdminRowActionMenu compact="row" label={`More actions for ${place.name}`} items={menuItems(place, { inPreview: true })} />}
            onWrite={() => setWriting({ place, otherDay: false })} onOffer={() => setWriting({ place, otherDay: true })} onStep={(step) => void run(place, step)} onLink={(action, conversationId) => void link(place, action, conversationId)} onDelete={() => setDeleting(place)} onClose={close} />
          : detail.failure && <AdminListPreview id={address.open} title="Place in line" onClose={close}>
            <AdminListState icon={<FileQuestion aria-hidden="true" />} title={missing ? "This place in line does not exist" : "The place in line did not load"} text={missing ? "It may have been deleted." : formatAdminQueryError(detail.failure, "The place in line did not load")}>{missing ? <AdminButton onClick={close}>Back to the list</AdminButton> : <AdminButton kind="main" onClick={detail.retry}>Try again</AdminButton>}</AdminListState>
          </AdminListPreview>)}
      />

      {writing && <WriteDialog place={writing.place} otherDay={writing.otherDay} chat={permissions.canReply ? (list.data?.items.find(({ id }) => id === writing.place.id) ?? (place?.id === writing.place.id ? place : writing.place)).conversation?.linked : null} onClose={() => setWriting(null)} onFailed={reload} onAsked={() => {
        setWriting(null);
        setFailure(null);
        showAdminToast(`Sent. ${firstName(writing.place.name)} is marked as asked.`);
        reload();
      }} onSent={(via) => {
        // The link opens in the same click; the save follows it, and a failure shows in the preview.
        setWriting(null);
        void run(writing.place, "ASKED", { via, otherDay: writing.otherDay });
      }} />}
      {adding && <AddDialog products={formProducts} onClose={() => setAdding(false)} onAdded={(added) => { setAdding(false); showAdminToast(`${firstName(added.name)} is on the waiting list`); openAnywhere(added); reload(); }} />}
      {deleting && <DeleteDialog place={deleting} onClose={() => setDeleting(null)} onFailed={reload} onDeleted={() => { if (address.open === deleting.id) close(); setDeleting(null); showAdminToast("Deleted"); reload(); }} />}
    </main>
  );
}
