"use client";

import { AdminButton } from "../ui/admin-controls";
import { AdminDialog } from "../ui/primitives";

/** Asked only when there is something to lose. The focus starts on staying, so a second Enter loses nothing. */
export function LeaveDialog({ changes, saving, onStay, onLeave, onSave }: { changes: Array<{ label: string; value: unknown }>; saving: boolean; onStay: () => void; onLeave: () => void; onSave: () => void }) {
  const [first] = changes;
  const value = changes.length === 1 && typeof first.value === "string" && first.value.trim() ? `, ${first.value.trim()}` : "";
  return <AdminDialog title="Leave without saving?" description={`${changes.length} ${changes.length === 1 ? "change" : "changes"} will be lost: ${changes.map(({ label }) => label).join(", ")}${value}.`} busy={saving} cancelLabel={null} onClose={onStay} onSubmit={onSave}
    actions={<div className="ui-dialog-leave"><AdminButton kind="quiet" disabled={saving} onClick={onLeave}>Leave and lose {changes.length === 1 ? "it" : "them"}</AdminButton><AdminButton data-first-focus disabled={saving} onClick={onStay}>Stay here</AdminButton><AdminButton type="submit" kind="main" saving={saving}>Save and leave</AdminButton></div>} />;
}
