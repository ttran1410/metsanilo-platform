"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import { AdminButton, AdminIconButton } from "../ui/admin-controls";
import { AdminNote, showAdminToast } from "../ui/admin-messages";

/** `saved` is the note this text replaces, and `version` and `updatedAt` the record it was read from. */
export type NoteDraft = { text: string; saved: string; version?: number; updatedAt?: string };
type Read = { version?: number; updatedAt?: string };
/** Why a save did not happen. `changed` says who changed what, when somebody else saved first. */
export type NoteFailure = { title: string; text: string; code?: string; changed?: string };

/**
 * The note on a customer or a picker, which only people in the admin see. The parent keeps the draft, so a reload of the
 * same record leaves it alone (#807). Give it the record's ID as key. Each area brings its own requests.
 */
export function RecordNote({ note, record, canEdit, empty = "No note yet.", draft, onDraft, onSaved, save, load, failure }: {
  note?: string | null;
  /** The version the note was read with. */
  record: Read;
  canEdit: boolean;
  empty?: string;
  draft: NoteDraft | null;
  onDraft: (draft: NoteDraft | null) => void;
  onSaved: () => void;
  save: (text: string, read: Read) => Promise<unknown>;
  /** The record as it is now, after somebody else saved first. */
  load: () => Promise<{ note?: string | null } & Read>;
  failure: (error: unknown, title: string) => NoteFailure;
}) {
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<NoteFailure | null>(null);
  const shown = note ?? "";

  async function submit(current: NoteDraft) {
    setSaving(true);
    setRefused(null);
    try {
      // Another change to the record does not matter, but a note that somebody else wrote meanwhile does.
      await save(current.text, shown === current.saved ? record : current);
      onDraft(null);
      showAdminToast("Note saved");
      onSaved();
    } catch (error) {
      const reason = failure(error, "Not saved.");
      const latest = reason.code === "STALE_VERSION" ? await load().catch(() => null) : null;
      if (latest) {
        const theirs = latest.note ?? "";
        onDraft({ ...current, saved: theirs, version: latest.version, updatedAt: latest.updatedAt });
        setRefused({ title: "Not saved.", text: `${reason.changed} ${theirs === current.saved ? "Save again to keep your note." : theirs ? `The note now says: “${theirs}” Save again to replace it.` : "The note is empty now. Save again to write yours."}` });
        onSaved();
      } else setRefused(reason);
    } finally { setSaving(false); }
  }

  return (
    <section className="ui-customer-note" aria-label="Note">
      <div><h3>Note</h3>{canEdit && !draft && <AdminIconButton kind="quiet" size="small" label="Edit note" icon={<Pencil aria-hidden="true" />} onClick={() => { setRefused(null); onDraft({ text: shown, saved: shown, version: record.version, updatedAt: record.updatedAt }); }} />}</div>
      {draft ? <form onSubmit={(event) => { event.preventDefault(); if (!saving) void submit(draft); }}>
        {refused && <AdminNote kind="blocking-error" title={refused.title} text={refused.text} />}
        <textarea autoFocus className="ui-control" aria-label="Note" rows={4} maxLength={2000} value={draft.text} onChange={(event) => onDraft({ ...draft, text: event.target.value })} />
        <div><AdminButton kind="quiet" disabled={saving} onClick={() => onDraft(null)}>Cancel</AdminButton><AdminButton type="submit" kind="main" saving={saving}>Save note</AdminButton></div>
      </form> : <p className={shown ? "ui-customer-note-text" : "ui-customer-quiet"}>{shown || empty}</p>}
    </section>
  );
}
