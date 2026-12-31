"use client";

import type { ReactNode } from "react";
import { MessageSquare } from "lucide-react";
import type { Picker, PickerAnswers } from "@/domain/pickers";
import { dateKeyInTimezone } from "@/lib/format";
import { formatPhone } from "@/domain/phone-number";
import { RecordNote, type NoteDraft } from "../shared/record-note";
import { AdminButton, initials } from "../ui/admin-controls";
import { AdminListPreview } from "../ui/admin-list";
import { AdminNote } from "../ui/admin-messages";
import { ContactButtons } from "../customers/customer-presentation";
import { loadPicker, pickerFailure, savePickerNote, type PickerFailure } from "./picker-requests";
import { orderDay } from "../orders/list/order-presentation";
import { shopTimezone } from "../shared/shop-location";
import { appliedDay, canComeText, EXPERIENCE, LANGUAGE, PickerStatusBadge, yesNo } from "./picker-presentation";

/** The details a later sign-up can change, as the preview names and shows them. */
/** `word`: an ordinary word, written small after "was"; names of people, places and languages keep their capital. */
const ANSWER_ROWS: Array<{ label: string; word?: true; text: (answers: Pick<Picker, keyof PickerAnswers>) => string }> = [
  { label: "Name", text: ({ name }) => name },
  { label: "Lives in", text: ({ town }) => town },
  { label: "Can come", word: true, text: canComeText },
  { label: "Has a car", word: true, text: ({ hasCar }) => yesNo(hasCar) },
  { label: "Has picked before", word: true, text: ({ experience }) => EXPERIENCE[experience] },
  { label: "Language", text: ({ language }) => language ? LANGUAGE[language] : "Not asked" },
];

/** Somebody signed up again: what changed, as "Pori, was Nakkila", and their message. */
function NewAnswers({ picker, answers }: { picker: Picker; answers: PickerAnswers }) {
  const changed = ANSWER_ROWS.filter(({ text }) => text(answers) !== text(picker));
  return <section className="ui-customer-note ui-picker-new-answers" aria-label="New answers">
    <h3>Signed up again, {orderDay(dateKeyInTimezone(shopTimezone(), picker.pendingAt ?? picker.updatedAt))}</h3>
    {changed.length ? <dl>{changed.map(({ label, word, text }) => <div key={label}><dt>{label}</dt><dd><strong>{text(answers)}</strong>, was {word ? text(picker).toLowerCase() : text(picker)}</dd></div>)}</dl> : <p>The same answers as before.</p>}
    {answers.message && answers.message !== picker.message && <p className="ui-customer-note-text">“{answers.message}”</p>}
  </section>;
}

/** One picker beside the list, or as the whole page on a phone: how to reach them, what they wrote, the note and the next step. */
export function PickerPreview({ picker, canManage, menu, failure, busy, draft, onDraft, onChanged, onTeam, onSendLink, onCalled, onAnswers, onClose }: {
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
  /** Somebody in the team: send them their private link (#1190). */
  onSendLink: () => void;
  onCalled: () => void;
  /** Use the new answers, or keep the old ones. */
  onAnswers: (choice: "use" | "keep") => void;
  onClose: () => void;
}) {
  const { status, pendingAnswers } = picker;
  // The new answers wait for a choice first; the next step comes after it.
  const actions = canManage && pendingAnswers ? <>
    <AdminButton kind="main" saving={busy} onClick={() => onAnswers("use")}>Use new answers</AdminButton>
    <AdminButton disabled={busy} onClick={() => onAnswers("keep")}>Keep old</AdminButton>
  </> : canManage && status === "TEAM" ? <AdminButton kind={draft ? "second" : "main"} icon={<MessageSquare aria-hidden="true" />} onClick={onSendLink}>Send the private link</AdminButton>
    : canManage && <>
    <AdminButton kind={status === "DECLINED" || draft ? "second" : "main"} saving={busy} onClick={onTeam}>Add to the team</AdminButton>
    {status === "NEW" && <AdminButton disabled={busy} onClick={onCalled}>Mark as called</AdminButton>}
  </>;
  return (
    <AdminListPreview id={picker.id} title={picker.name} lead={<span className="ui-account-initials" aria-hidden="true">{initials(picker.name)}</span>} badge={<PickerStatusBadge status={status} />} menu={menu} onClose={onClose} actions={actions}>
      {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
      <div className="ui-customer-contact"><p>{formatPhone(picker.mobile)}</p><ContactButtons customer={picker} /></div>
      {pendingAnswers && <NewAnswers picker={picker} answers={pendingAnswers} />}
      {picker.message && <section className="ui-customer-note" aria-label="Message"><div><h3>Message</h3></div><p className="ui-customer-note-text">{picker.message}</p></section>}
      <RecordNote key={picker.id} note={picker.note} record={picker} canEdit={canManage} empty="No note yet. Pickers never see this." draft={draft} onDraft={onDraft} onSaved={onChanged}
        save={(text, read) => savePickerNote(picker.id, text, read)} load={() => loadPicker(picker.id)} failure={pickerFailure} />
      <dl>
        <div><dt>Lives in</dt><dd>{picker.town}</dd></div>
        <div><dt>Can come</dt><dd>{canComeText(picker)}</dd></div>
        <div><dt>Has a car</dt><dd>{yesNo(picker.hasCar)}</dd></div>
        <div><dt>Has picked before</dt><dd>{EXPERIENCE[picker.experience]}</dd></div>
        <div><dt>18 or over, lives in Finland</dt><dd>Yes</dd></div>
        {picker.language && <div><dt>Language</dt><dd>{LANGUAGE[picker.language]}</dd></div>}
        <div><dt>Applied</dt><dd>{appliedDay(picker)}</dd></div>
      </dl>
    </AdminListPreview>
  );
}
