"use client";

import { RecordNote, type NoteDraft } from "../shared/record-note";
import { customerFailure, loadCustomer, saveCustomerNote } from "./customer-requests";
import type { CustomerRow } from "./types/customer-row";

export type { NoteDraft };

/** The note on a customer. Give it the customer's ID as key. */
export function CustomerNote({ customer, canEdit, draft, onDraft, onSaved }: { customer: CustomerRow; canEdit: boolean; draft: NoteDraft | null; onDraft: (draft: NoteDraft | null) => void; onSaved: () => void }) {
  return <RecordNote note={customer.notes} record={customer} canEdit={canEdit} draft={draft} onDraft={onDraft} onSaved={onSaved}
    save={(text, read) => saveCustomerNote(customer.id, text, read)}
    load={async () => { const { customer: latest } = await loadCustomer(customer.id); return { note: latest.notes, version: latest.version, updatedAt: latest.updatedAt }; }}
    failure={(error, title) => customerFailure(error, title)} />;
}
