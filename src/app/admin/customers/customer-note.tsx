"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import { AdminButton, AdminIconButton } from "../ui/admin-controls";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { customerFailure, loadCustomer, saveCustomerNote, type CustomerFailure } from "./customer-requests";
import type { CustomerRow } from "./types/customer-row";

/** `saved` is the note this text replaces, and `version` and `updatedAt` the profile it was read from. */
export type NoteDraft = { text: string; saved: string; version?: number; updatedAt?: string };

/** The parent keeps the draft, so a reload of the same customer leaves it alone (#807). Give it the customer's ID as key. */
export function CustomerNote({ customer, canEdit, draft, onDraft, onSaved }: { customer: CustomerRow; canEdit: boolean; draft: NoteDraft | null; onDraft: (draft: NoteDraft | null) => void; onSaved: () => void }) {
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<CustomerFailure | null>(null);
  const note = customer.notes ?? "";

  async function save(current: NoteDraft) {
    setSaving(true);
    setFailure(null);
    try {
      // Another change to the profile does not matter, but a note that somebody else wrote meanwhile does.
      await saveCustomerNote(customer.id, current.text, note === current.saved ? customer : current);
      onDraft(null);
      showAdminToast("Note saved");
      onSaved();
    } catch (error) {
      const refused = customerFailure(error, "Not saved.");
      const latest = refused.code === "STALE_VERSION" ? await loadCustomer(customer.id).catch(() => null) : null;
      if (latest) {
        const theirs = latest.customer.notes ?? "";
        onDraft({ ...current, saved: theirs, version: latest.customer.version, updatedAt: latest.customer.updatedAt });
        setFailure({ title: "Not saved.", text: `${refused.changed} ${theirs === current.saved ? "Save again to keep your note." : theirs ? `The note now says: “${theirs}” Save again to replace it.` : "The note is empty now. Save again to write yours."}` });
        onSaved();
      } else setFailure(refused);
    } finally { setSaving(false); }
  }

  return (
    <section className="ui-customer-note" aria-label="Note">
      <div><h3>Note</h3>{canEdit && !draft && <AdminIconButton kind="quiet" size="small" label="Edit note" icon={<Pencil aria-hidden="true" />} onClick={() => { setFailure(null); onDraft({ text: note, saved: note, version: customer.version, updatedAt: customer.updatedAt }); }} />}</div>
      {draft ? <form onSubmit={(event) => { event.preventDefault(); if (!saving) void save(draft); }}>
        {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
        <textarea autoFocus className="ui-control" aria-label="Note" rows={4} maxLength={2000} value={draft.text} onChange={(event) => onDraft({ ...draft, text: event.target.value })} />
        <div><AdminButton kind="quiet" disabled={saving} onClick={() => onDraft(null)}>Cancel</AdminButton><AdminButton type="submit" kind="main" saving={saving}>Save note</AdminButton></div>
      </form> : <p className={note ? "ui-customer-note-text" : "ui-customer-quiet"}>{note || "No note yet."}</p>}
    </section>
  );
}
