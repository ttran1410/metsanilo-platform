"use client";

import { useState } from "react";
import type { OldPicker } from "@/domain/pickers";
import { formatStorefrontDate } from "@/lib/format";
import { AdminConfirmDialog } from "../presentation";
import { AdminButton } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { deleteOldPickers, pickerFailure, type PickerFailure } from "./picker-requests";

const SINCE: Record<OldPicker["reason"], string> = { ADDED: "added", ANSWERED: "last answered", SIGNED_UP_AGAIN: "signed up again", LEFT_TEAM: "left the team", LAST_TRIP: "last trip" };

/** "2 applications", or "3 pickers" when some of them were in the team. */
function oldWords(old: OldPicker[]) {
  const applications = old.every(({ reason }) => reason !== "LEFT_TEAM" && reason !== "LAST_TRIP");
  const noun = applications ? (old.length === 1 ? "application" : "applications") : (old.length === 1 ? "picker" : "pickers");
  return { count: `${old.length} ${noun}`, applications };
}

/** The yellow note about pickers the privacy notice says are deleted by now (#1187). Nothing is deleted by itself. */
export function OldPickersNote({ old, onOpen }: { old: OldPicker[]; onOpen: () => void }) {
  const { count, applications } = oldWords(old);
  const verb = old.length === 1 ? "is" : "are";
  return <AdminNote kind="warning" id="pickers-old" title={applications ? `${count} ${verb} older than 12 months.` : `${count} ${verb} past the time in the privacy notice.`}
    text={`The privacy notice says that ${old.length === 1 ? "it is" : "they are"} deleted.`} action={<AdminButton size="small" onClick={onOpen}>See and delete</AdminButton>} />;
}

export function OldPickersDialog({ old: loaded, onClose, onDone, onFailed }: { old: OldPicker[]; onClose: () => void; onDone: (deleted: number) => void; /** Loads the list again, so the next try uses what changed. */ onFailed: () => void }) {
  // The list loads again after a failure; the dialog keeps the names the person saw. The server decides again on each try.
  const [old] = useState(loaded);
  const [failure, setFailure] = useState<PickerFailure | null>(null);
  const { count, applications } = oldWords(old);
  async function confirm() {
    setFailure(null);
    try {
      onDone((await deleteOldPickers(old)).deleted);
    } catch (error) {
      setFailure(pickerFailure(error, "Nothing was deleted."));
      onFailed();
    }
  }
  const stale = failure?.code === "STALE_VERSION";
  return (
    <AdminConfirmDialog open title={`Delete ${count.replace(/^(\d+) /, "$1 old ")}?`}
      description={applications ? "They are more than 12 months old and did not lead to the team." : "The privacy notice keeps applications for 12 months, and people who left the team for 24 months."}
      confirmLabel="Delete for good" cancelLabel="Back" destructive blocked={stale} onCancel={onClose} onConfirm={confirm}>
      {failure && <AdminNote kind="blocking-error" title={failure.title} text={stale ? "Somebody changed one of these pickers. Close this and look at the list again." : failure.text} />}
      <ul className="ui-old-pickers">
        {old.map((picker) => <li key={picker.id}><strong>{picker.name}</strong>, {SINCE[picker.reason]} {formatStorefrontDate(picker.since, "en", { day: "numeric", month: "long", year: "numeric" })}</li>)}
      </ul>
      <AdminNote kind="blocking-warning" text="The phones, notes and other details are deleted for good. Names stay only on purchases, for bookkeeping." />
    </AdminConfirmDialog>
  );
}
