"use client";

import type { ReactNode } from "react";
import type { Picker } from "@/domain/pickers";
import { formatPhone } from "@/domain/phone-number";
import { RecordNote, type NoteDraft } from "../shared/record-note";
import { AdminButton, initials } from "../ui/admin-controls";
import { AdminListPreview } from "../ui/admin-list";
import { AdminNote } from "../ui/admin-messages";
import { ContactButtons } from "../customers/customer-presentation";
import { loadPicker, pickerFailure, savePickerNote, type PickerFailure } from "./picker-requests";
import { appliedDay, canComeText, EXPERIENCE, PickerStatusBadge, yesNo } from "./picker-presentation";

/** One picker beside the list, or as the whole page on a phone: how to reach them, what they wrote, the note and the next step. */
export function PickerPreview({ picker, canManage, menu, failure, busy, draft, onDraft, onChanged, onTeam, onCalled, onClose }: {
  picker: Picker;
  canManage: boolean;
  menu: ReactNode;
  /** Why the last step did not happen. */
  failure: PickerFailure | null;
  busy: boolean;
  draft: NoteDraft | null;
  onDraft: (draft: NoteDraft | null) => void;
  onChanged: () => void;
  onTeam: () => void;
  onCalled: () => void;
  onClose: () => void;
}) {
  const { status } = picker;
  const actions = canManage && status !== "TEAM" && <>
    <AdminButton kind={status === "DECLINED" || draft ? "second" : "main"} saving={busy} onClick={onTeam}>Add to the team</AdminButton>
    {status === "NEW" && <AdminButton disabled={busy} onClick={onCalled}>Mark as called</AdminButton>}
  </>;
  return (
    <AdminListPreview id={picker.id} title={picker.name} lead={<span className="ui-account-initials" aria-hidden="true">{initials(picker.name)}</span>} badge={<PickerStatusBadge status={status} />} menu={menu} onClose={onClose} actions={actions}>
      {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
      <div className="ui-customer-contact"><p>{formatPhone(picker.mobile)}</p><ContactButtons customer={picker} /></div>
      {picker.message && <section className="ui-customer-note" aria-label="Message"><div><h3>Message</h3></div><p className="ui-customer-note-text">{picker.message}</p></section>}
      <RecordNote key={picker.id} note={picker.note} record={picker} canEdit={canManage} empty="No note yet. Pickers never see this." draft={draft} onDraft={onDraft} onSaved={onChanged}
        save={(text, read) => savePickerNote(picker.id, text, read)} load={() => loadPicker(picker.id)} failure={pickerFailure} />
      <dl>
        <div><dt>Lives in</dt><dd>{picker.town}</dd></div>
        <div><dt>Can come</dt><dd>{canComeText(picker)}</dd></div>
        <div><dt>Has a car</dt><dd>{yesNo(picker.hasCar)}</dd></div>
        <div><dt>Has picked before</dt><dd>{EXPERIENCE[picker.experience]}</dd></div>
        <div><dt>18 or over, lives in Finland</dt><dd>Yes</dd></div>
        <div><dt>Applied</dt><dd>{appliedDay(picker)}</dd></div>
      </dl>
    </AdminListPreview>
  );
}
