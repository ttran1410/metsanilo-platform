"use client";

import { useState } from "react";
import { DELETION_REASON_LENGTH, isOrderNumber, type OrderDeletion } from "@/domain/order-deletion";
import { AdminDialog } from "../../presentation";
import { AdminButton, AdminField } from "../../ui/admin-controls";
import { AdminNote } from "../../ui/admin-messages";

/** Asks for the order's number and a reason; the server checks both again (#1120). */
export function DeleteOrderDialog({ publicReference, description, saving, failure, onDelete, onClose }: { publicReference: string; description: string; saving: boolean; failure: { title: string; text: string } | null; onDelete: (deletion: OrderDeletion) => void; onClose: () => void }) {
  const [number, setNumber] = useState("");
  const [reason, setReason] = useState("");
  const [checked, setChecked] = useState(false);
  const numberError = isOrderNumber(number, publicReference) ? undefined : `Write the number of this order: ${publicReference}.`;
  const reasonError = reason.trim().length < DELETION_REASON_LENGTH.min ? "Write a short reason. It is kept in the audit log." : undefined;
  function submit() {
    setChecked(true);
    if (!numberError && !reasonError) onDelete({ publicReference: number.trim(), reason: reason.trim() });
  }
  return (
    <AdminDialog title={`Delete ${publicReference} for good?`} description={description} busy={saving} cancelLabel="Keep order" onClose={onClose} onSubmit={submit} actions={<AdminButton type="submit" kind="danger" saving={saving}>Delete for good</AdminButton>}>
      {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
      <AdminField label="Reason" hint="It stays in the audit log. Do not write names, phone numbers or other customer details." error={checked ? reasonError : undefined}>{(control) => <input {...control} autoComplete="off" maxLength={DELETION_REASON_LENGTH.max} value={reason} placeholder="For example: a test order" onChange={(event) => setReason(event.target.value)} />}</AdminField>
      <AdminField label="Order number" hint={`Write ${publicReference} to confirm.`} error={checked ? numberError : undefined}>{(control) => <input {...control} autoComplete="off" spellCheck={false} value={number} onChange={(event) => setNumber(event.target.value)} />}</AdminField>
    </AdminDialog>
  );
}
