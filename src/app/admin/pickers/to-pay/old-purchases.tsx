"use client";

import { useState } from "react";
import { PURCHASE_KEPT_YEARS } from "@/domain/berry-purchase-values";
import type { listOldPurchases } from "@/domain/berry-purchases";
import { formatEuros } from "@/lib/format";
import { AdminConfirmDialog } from "../../presentation";
import { AdminRequestError, adminRequest } from "../../shared/admin-response";
import { AdminButton } from "../../ui/admin-controls";
import { AdminNote } from "../../ui/admin-messages";

export type OldPurchases = Awaited<ReturnType<typeof listOldPurchases>>;
export const OLD_PURCHASES_PATH = "/api/admin/berry-purchases/old";

const purchases = (count: number, old = "") => `${count} ${old}${count === 1 ? "purchase" : "purchases"}`;
export const oldPurchasesDeleted = (count: number) => `${purchases(count, "old ")} deleted`;

/** The yellow note about purchases the privacy notice says are deleted by now (#1191). Nothing is deleted by itself. */
export function OldPurchasesNote({ old: { count }, onOpen }: { old: OldPurchases; onOpen: () => void }) {
  return <AdminNote kind="warning" id="purchases-old" title={`${purchases(count)} ${count === 1 ? "is" : "are"} past the time in the privacy notice.`}
    text={`The privacy notice says that ${count === 1 ? "it is" : "they are"} deleted.`} action={<AdminButton size="small" onClick={onOpen}>See and delete</AdminButton>} />;
}

export function OldPurchasesDialog({ old: loaded, onClose, onDone, onFailed }: { old: OldPurchases; onClose: () => void; onDone: (deleted: number) => void; onFailed: () => void }) {
  // The list loads again after a failure; the dialog keeps the numbers the person saw.
  const [{ count, years }] = useState(loaded);
  const [failure, setFailure] = useState<{ title: string; text: string; stale: boolean } | null>(null);
  async function confirm() {
    setFailure(null);
    try {
      onDone((await adminRequest<{ deleted: number }>(OLD_PURCHASES_PATH, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ count }) })).deleted);
    } catch (error) {
      const refused = error instanceof AdminRequestError && error.status < 500 && error.code;
      setFailure(!refused ? { title: "We could not reach the shop.", text: "It is not known if they were deleted. Close this and look at the list again.", stale: true }
        : { title: "Nothing was deleted.", text: refused === "STALE_VERSION" ? "Somebody changed one of these purchases. Close this and look at the list again." : error.message, stale: refused === "STALE_VERSION" });
      onFailed();
    }
  }
  return <AdminConfirmDialog open title={`Delete ${purchases(count, "old ")}?`} description={`They are kept for ${PURCHASE_KEPT_YEARS} years from the end of their year.`}
    confirmLabel="Delete for good" cancelLabel="Back" destructive blocked={failure?.stale} onCancel={onClose} onConfirm={confirm}>
    {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
    <ul className="ui-old-pickers">{years.map(({ year, count: ofYear, totalCents }) => <li key={year}><strong>{year}</strong>: {purchases(ofYear)}, {formatEuros(totalCents, "fi")}</li>)}</ul>
    <AdminNote kind="blocking-warning" text="The records and the names on them are deleted for good." />
  </AdminConfirmDialog>;
}
