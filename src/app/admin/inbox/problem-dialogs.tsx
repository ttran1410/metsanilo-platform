"use client";

import { useState, type ReactNode } from "react";
import { AdminButton, AdminField, AdminSelect } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { AdminDialog } from "../ui/primitives";
import { shownName } from "./inbox-presentation";
import { blockVisitor, deleteConversation, inboxFailure, type ConversationDetail, type InboxFailure } from "./inbox-requests";

/** A fixed list, so no name or number gets into the audit log. */
const REASONS = ["The customer asked for it", "Spam or a test", "Written to the wrong shop"];

type Props = { detail: ConversationDetail; onDone: () => void; /** Loads the conversation again, so the next try uses what changed. */ onFailed: () => void; onClose: () => void };

/** Saves while the dialog stays, and shows in it what did not work. */
function useSaving({ onDone, onFailed }: Props, title: string) {
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<InboxFailure | null>(null);
  const save = async (run: () => Promise<unknown>) => {
    setSaving(true);
    setFailure(null);
    try { await run(); onDone(); }
    catch (error) { setFailure(inboxFailure(error, title)); setSaving(false); onFailed(); }
  };
  const note: ReactNode = failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} supportId={failure.supportId} />;
  return { saving, save, note };
}

export function BlockDialog(props: Props) {
  const { detail, onClose } = props;
  const { saving, save, note } = useSaving(props, "Not blocked.");
  return <AdminDialog title={`Block ${shownName(detail.name)}?`} description="They cannot write in the chat from this browser any more, and see our phone number. Reservations and the place in line stay. You can unblock at any time." busy={saving} onClose={onClose} onSubmit={() => void save(() => blockVisitor(detail.contact, true))}
    actions={<AdminButton type="submit" kind="danger" saving={saving}>Block</AdminButton>}>{note}</AdminDialog>;
}

export function DeleteConversationDialog(props: Props) {
  const { detail, onClose } = props;
  const [reason, setReason] = useState("");
  const [checked, setChecked] = useState(false);
  const { saving, save, note } = useSaving(props, "Not deleted.");
  return <AdminDialog title="Delete this conversation?" description="All its messages are deleted now, also for the customer. This cannot be undone. The customer, orders and place in line stay." busy={saving} onClose={onClose}
    onSubmit={() => { setChecked(true); if (reason) void save(() => deleteConversation(detail, reason)); }}
    actions={<AdminButton type="submit" kind="danger" saving={saving}>Delete</AdminButton>}>
    {note}
    <AdminField label="Reason" hint="Kept in the audit log, without the name or the text." error={checked && !reason ? "Choose a reason." : undefined}>{(control) => <AdminSelect {...control} value={reason} onChange={(event) => setReason(event.target.value)}>
      <option value="" disabled>Choose a reason</option>
      {REASONS.map((one) => <option key={one}>{one}</option>)}
    </AdminSelect>}</AdminField>
  </AdminDialog>;
}
