"use client";

import { useState } from "react";
import { FileQuestion, Plus } from "lucide-react";
import type { OldPicker, Picker } from "@/domain/pickers";
import type { PickerStatus, PickerView } from "@/domain/picker-values";
import { formatPhone } from "@/domain/phone-number";
import { permissionLabel } from "@/lib/permissions";
import { copyToClipboard } from "../orders/detail/order-cards";
import { AdminConfirmDialog } from "../presentation";
import { formatAdminQueryError } from "../shared/admin-query-result";
import type { NoteDraft } from "../shared/record-note";
import { useAdminListAddress, useAdminListData, useOpenRecord } from "../shared/use-admin-list";
import { useListDraft } from "../shared/use-list-draft";
import { AdminButton, AdminButtonLink, initials } from "../ui/admin-controls";
import { AdminHeaderActions } from "../ui/admin-header-actions";
import { AdminList, AdminListPreview, AdminListState, type AdminListColumn } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { AdminRowActionMenu, type ActionMenuItem } from "../ui/admin-row-action-menu";
import { OldPickersDialog, OldPickersNote } from "./old-pickers";
import { PickerForm } from "./picker-form";
import { PickerLinkDialog, type PickerLink } from "./picker-link";
import { canComeText, PickerRowBadge, yesNo, type PickerPermissions } from "./picker-presentation";
import { PickerPreview } from "./picker-preview";
import { deletePicker, loadPickerLink, movePicker, OLD_PICKERS_PATH, pickerFailure, pickerPath, settleAnswers, type PickerFailure } from "./picker-requests";
import { CAN_COME_OPTIONS, CAR_OPTIONS, PICKERS_ADDRESS, pickersRequestPath } from "./url-state";
import "../customers/customers.css";
import "./pickers.css";

/** The counts cover the whole shop, not the search. */
type PickerPage = { items: Picker[]; total: number; summary: { all: number; decide: number; team: number; declined: number }; /** Whether people can sign up in the shop. */ pageVisible: boolean };

const EMPTY: Record<PickerView, { title: string; text: string; done?: boolean }> = {
  all: { title: "No pickers yet", text: "Add a person who calls you. People who sign up in the shop come here too." },
  decide: { title: "Everyone has an answer", text: "New applications appear here, and the number shows in the menu.", done: true },
  team: { title: "Nobody in the team yet", text: "Pickers you add to the team are kept in this list." },
  declined: { title: "Nobody here", text: "Pickers you put here are kept in this list." },
};

/** The questions asked before a step that cannot be undone, or that stops somebody's picking or their link. */
type Question = { kind: "out" | "delete" | "new link"; picker: Picker };
const MOVED: Partial<Record<PickerStatus, (name: string) => string>> = { CALLED: () => "Saved as called", TEAM: (name) => `${name} is in the team`, DECLINED: (name) => `${name}: not now` };

export function PickersWorkspace({ permissions: { canManage, canOpenSettings } }: { permissions: PickerPermissions }) {
  const [latest, change] = useAdminListAddress(PICKERS_ADDRESS);
  const { address, draft, onDraft, question: leaving } = useListDraft<NoteDraft, typeof latest>(latest, change);
  const list = useAdminListData<PickerPage>(pickersRequestPath(address), "pickers-list", "Pickers");
  const row = list.data?.items.find(({ id }) => id === address.open);
  // A link can name somebody on another page or in another view.
  const detail = useAdminListData<Picker>(address.open && list.data && !row ? pickerPath(address.open) : null, "picker-detail", "The picker");
  const picker = useOpenRecord(row ?? detail.data, address.open, detail.failure !== null);
  // Only people who may delete are reminded. When it does not load, the list works without the note.
  const old = useAdminListData<{ items: OldPicker[] }>(canManage ? OLD_PICKERS_PATH : null, "pickers-old", "Old pickers");
  const [deletingOld, setDeletingOld] = useState(false);
  const [form, setForm] = useState<{ picker?: Picker } | null>(null);
  /** The private link to send (#1190); `link` is there after "Make a new link". */
  const [sending, setSending] = useState<{ picker: Picker; link?: PickerLink } | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [failure, setFailure] = useState<(PickerFailure & { id: string }) | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const summary = list.latest?.summary;
  const missing = detail.failure?.code === "NOT_FOUND";

  const reload = () => { list.reload(); detail.reload(); old.reload(); window.dispatchEvent(new Event("metsanilo:pickers-updated")); };
  const close = () => change({ open: "" });
  const open = (id: string) => { setFailure(null); change({ open: id }); };
  /** From anywhere in the list: shows the picker, also outside the current view. */
  const openAnywhere = (id: string) => { setForm(null); setFailure(null); change({ view: "all", q: "", filters: { canCome: "", car: "" }, open: id }); };

  async function move(target: Picker, status: PickerStatus) {
    await step(target, async () => { await movePicker(target, status); return MOVED[status]!(target.name); });
  }

  /** One step on one picker, with its toast; a refusal shows in the preview. */
  async function step(target: Picker, run: () => Promise<string>) {
    setBusy(target.id);
    setFailure(null);
    try {
      showAdminToast(await run());
    } catch (error) {
      const refused = pickerFailure(error, "Not saved.");
      setFailure({ ...refused, ...(refused.changed && { text: `${refused.changed} Look at the picker again and choose.` }), id: target.id });
      if (address.open !== target.id) change({ open: target.id });
    } finally {
      setBusy(null);
      reload();
    }
  }

  const menuItems = (item: Picker, { inPreview = false } = {}): ActionMenuItem[] => [
    ...(inPreview ? [] : [{ id: "open", label: "Open", onClick: () => open(item.id) }]),
    ...(canManage ? [
      ...(item.status === "NEW" && !inPreview ? [{ id: "called", label: "Mark as called", onClick: () => void move(item, "CALLED") }] : []),
      // The preview has it as its own button.
      ...(item.status !== "TEAM" && !inPreview ? [{ id: "team", label: "Add to the team", onClick: () => void move(item, "TEAM") }] : []),
      ...(item.status === "TEAM" ? [
        // The preview has it as its own button.
        ...(inPreview ? [] : [{ id: "send-link", label: "Send the private link", onClick: () => setSending({ picker: item }) }]),
        { id: "new-link", label: "Make a new link", onClick: () => setQuestion({ kind: "new link", picker: item }) },
      ] : []),
      { id: "edit", label: "Edit details", onClick: () => setForm({ picker: item }) },
    ] : []),
    { id: "copy", label: "Copy phone number", onClick: () => copyToClipboard(item.mobile) },
    ...(canManage ? [
      ...(item.status === "NEW" || item.status === "CALLED" ? [{ id: "declined", label: "Not now", onClick: () => void move(item, "DECLINED") }] : []),
      ...(item.status === "TEAM" ? [{ id: "out", label: "Take out of the team", danger: true, onClick: () => setQuestion({ kind: "out", picker: item }) }] : []),
      ...(item.status === "DECLINED" ? [{ id: "delete", label: "Delete for good", danger: true, onClick: () => setQuestion({ kind: "delete", picker: item }) }] : []),
    ] : []),
  ];

  const columns: Array<AdminListColumn<Picker>> = [
    { id: "name", label: "Picker", width: "26%", cell: (item) => <><strong>{item.name}</strong><small>{formatPhone(item.mobile)}</small></> },
    { id: "town", label: "Town", width: "15%", cell: (item) => item.town },
    { id: "times", label: "Can come", wide: true, cell: canComeText },
    { id: "car", label: "Has a car", width: "12%", cell: (item) => yesNo(item.hasCar) },
    { id: "status", label: "Status", width: "136px", cell: (item) => <PickerRowBadge picker={item} /> },
    { id: "more", label: "", width: "52px", align: "right", cell: (item) => <AdminRowActionMenu compact="row" label={`More actions for ${item.name}`} items={menuItems(item)} /> },
  ];

  return (
    <main className="contents">
      {canManage && <AdminHeaderActions><AdminButton kind="main" className="ui-header-new" icon={<Plus aria-hidden="true" />} onClick={() => setForm({})}><span>New<span> picker</span></span></AdminButton></AdminHeaderActions>}
      <AdminList
        one="picker"
        many="pickers"
        views={[
          { id: "all", label: "All", count: summary?.all },
          { id: "decide", label: "To decide", count: summary?.decide },
          { id: "team", label: "In the team", count: summary?.team },
          { id: "declined", label: "Not now", count: summary?.declined },
        ]}
        view={address.view}
        search={{ label: "Name, phone or town", value: latest.q }}
        filters={[
          { name: "canCome", label: "Can come", value: address.filters.canCome, options: [...CAN_COME_OPTIONS] },
          { name: "car", label: "Car", value: address.filters.car, options: CAR_OPTIONS },
        ]}
        rows={list.data?.items ?? null}
        total={list.data?.total ?? 0}
        page={address.page}
        pageSize={address.pageSize}
        failure={list.failure}
        onRetry={list.retry}
        onChange={change}
        rowId={({ id }) => id}
        columns={columns}
        phoneRow={(item) => <span className="ui-customer-phone-row">
          <span className="ui-account-initials" aria-hidden="true">{initials(item.name)}</span>
          <span><span className="ui-customer-name"><strong>{item.name}</strong></span><small>{item.town}, {canComeText(item).toLowerCase()}</small></span>
          <span><PickerRowBadge picker={item} /></span>
        </span>}
        empty={{ ...EMPTY[address.view], action: address.view === "all" ? canManage && <AdminButton onClick={() => setForm({})}>New picker</AdminButton> : address.view === "decide" ? <AdminButton onClick={() => change({ view: "team" })}>See the team</AdminButton> : <AdminButton onClick={() => change({ view: "all" })}>All pickers</AdminButton> }}
        notice={<>
          {list.latest?.pageVisible === false && <AdminNote kind="information" id="pickers-page-hidden" title="The page “Become a picker” is hidden in the shop." text="Nobody can sign up there. Your team still sees its own pages."
            action={canOpenSettings && <AdminButtonLink size="small" href="/admin/settings?section=storefront">Settings</AdminButtonLink>} />}
          {canManage
            ? address.view !== "team" && !!old.latest?.items.length && <OldPickersNote old={old.latest.items} onOpen={() => setDeletingOld(true)} />
            : <AdminNote kind="information" id="pickers-view-only" title="You can look, but not change pickers." text={`Ask an admin for the permission “${permissionLabel("pickers.manage")}”.`} />}
        </>}
        openId={address.open}
        preview={address.open && (picker
          ? <PickerPreview picker={picker} canManage={canManage} menu={<AdminRowActionMenu compact="row" label={`More actions for ${picker.name}`} items={menuItems(picker, { inPreview: true })} />}
            failure={failure?.id === picker.id ? failure : null} busy={busy === picker.id} draft={draft} onDraft={onDraft} onChanged={reload}
            onTeam={() => void move(picker, "TEAM")} onSendLink={() => setSending({ picker })} onCalled={() => void move(picker, "CALLED")}
            onAnswers={(choice) => void step(picker, async () => { await settleAnswers(picker, choice); return choice === "use" ? "New answers used" : "Old answers kept"; })} onClose={close} />
          : detail.failure && <AdminListPreview id={address.open} title="Picker" onClose={close}>
            <AdminListState icon={<FileQuestion aria-hidden="true" />} title={missing ? "This picker does not exist" : "The picker did not load"} text={missing ? "The picker may have been deleted." : formatAdminQueryError(detail.failure, "The picker did not load")}>{missing ? <AdminButton onClick={close}>Back to pickers</AdminButton> : <AdminButton kind="main" onClick={detail.retry}>Try again</AdminButton>}</AdminListState>
          </AdminListPreview>)}
      />

      {leaving && <AdminConfirmDialog open title="Leave without saving?" description="The note you wrote is not saved." confirmLabel="Discard the note" cancelLabel="Keep writing" destructive onCancel={leaving.onStay} onConfirm={leaving.onDiscard} />}
      {deletingOld && old.latest && <OldPickersDialog old={old.latest.items} onClose={() => setDeletingOld(false)} onFailed={reload} onDone={(deleted) => {
        setDeletingOld(false);
        if (old.latest?.items.some(({ id }) => id === address.open)) close();
        showAdminToast(deleted === 1 ? "1 old picker deleted" : `${deleted} old pickers deleted`);
        reload();
      }} />}
      {question && <QuestionDialog question={question} onClose={() => setQuestion(null)} onFailed={reload} onNewLink={(link) => { setQuestion(null); showAdminToast("New link made. The old one no longer works."); setSending({ picker: question.picker, link }); }}
        onDone={(text) => { if (question.kind === "delete" && address.open === question.picker.id) close(); setQuestion(null); showAdminToast(text); reload(); }} />}
      {sending && <PickerLinkDialog picker={sending.picker} link={sending.link} onClose={() => setSending(null)} />}
      {form && <PickerForm picker={form.picker} onClose={() => setForm(null)} onOpen={openAnywhere} onSaved={(saved) => {
        setForm(null);
        showAdminToast(form.picker ? "Details saved" : `${saved.name} is added`);
        if (form.picker) open(saved.id); else openAnywhere(saved.id);
        reload();
      }} />}
    </main>
  );
}

function QuestionDialog({ question: { kind, picker }, onClose, onDone, onNewLink, onFailed }: { question: Question; onClose: () => void; onDone: (text: string) => void; onNewLink: (link: PickerLink) => void; /** Loads the list again, so the next try uses what changed. */ onFailed: () => void }) {
  const [failure, setFailure] = useState<PickerFailure | null>(null);
  async function confirm() {
    setFailure(null);
    if (kind === "new link") {
      try {
        onNewLink(await loadPickerLink(picker.id, true));
      } catch (error) {
        setFailure(pickerFailure(error, "No new link."));
        onFailed();
      }
      return;
    }
    try {
      if (kind === "delete") await deletePicker(picker); else await movePicker(picker, "DECLINED");
      onDone(kind === "delete" ? "Details deleted" : `${picker.name} is out of the team`);
    } catch (error) {
      setFailure(pickerFailure(error, kind === "delete" ? "Not deleted." : "Not saved."));
      onFailed();
    }
  }
  const note = failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.changed ? `${failure.changed} Close this and look again.` : failure.text} />;
  // A place on a coming trip stays held when somebody leaves the team, so the question says it (#1189).
  const trips = picker.comingTrips ?? 0;
  const tripWords = `${trips} ${trips === 1 ? "trip" : "trips"}`;
  if (kind === "new link") return <AdminConfirmDialog open title={`Make a new link for ${picker.name}?`} description="The old link stops working at once. Then send the new one." confirmLabel="Make a new link" cancelLabel="Back" onCancel={onClose} onConfirm={confirm}>{note}</AdminConfirmDialog>;
  return kind === "delete"
    ? <AdminConfirmDialog open title={`Delete ${picker.name} for good?`} description={`The name, phone and message are deleted. If the shop has bought berries from them, those records stay with the name, for bookkeeping.${trips ? ` ${picker.name} is coming to ${tripWords}: those answers are deleted too, and the places become free.` : ""} This cannot be undone.`} confirmLabel="Delete for good" cancelLabel="Back" destructive onCancel={onClose} onConfirm={confirm}>{note}</AdminConfirmDialog>
    : <AdminConfirmDialog open title={`Take ${picker.name} out of the team?`} description={`They move to Not now. You can add them back later. Their private link stops working.${trips ? ` ${picker.name} is coming to ${tripWords}. The places stay taken, marked Not in the team, until you write No by phone on each trip.` : ""}`} confirmLabel="Take out" cancelLabel="Back" destructive onCancel={onClose} onConfirm={confirm}>{note}</AdminConfirmDialog>;
}
