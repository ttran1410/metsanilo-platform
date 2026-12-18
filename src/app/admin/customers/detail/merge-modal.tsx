"use client";

import { useState } from "react";
import { useAdminDialogFocus } from "../../presentation";
import { mergeCustomers } from "../actions/use-customer-record-action-controller";

type CustomerConflict = {
  version?: number;
  streetAddress?: string | null;
  postalCode?: string | null;
  city?: string | null;
  preferredFulfillmentMethod?: string | null;
  preferredLanguage?: string | null;
  marketingConsentStatus?: string;
  id: string;
  name: string;
  mobile: string | null;
  email?: string | null;
  notes?: string | null;
  createdAt?: string;
};

export function MergeModal({
  primaryCustomer,
  duplicateCustomer,
  onClose,
  onMerged,
  onMerge = mergeCustomers,
}: {
  primaryCustomer: CustomerConflict;
  duplicateCustomer: CustomerConflict;
  onClose: () => void;
  onMerged: () => void;
  onMerge?: (primaryId: string, duplicateId: string, reason: string, confirmProfilePrecedence?: boolean, primaryVersion?: number, duplicateVersion?: number) => Promise<{ ok: true } | { ok: false; message: string }>;
}) {
  const dialogRef = useAdminDialogFocus(true, onClose);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmProfilePrecedence, setConfirmProfilePrecedence] = useState(false);
  const [reason, setReason] = useState("");

  async function handleMerge() {
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setError("A reason is required to merge customer profiles.");
      return;
    }
    setBusy(true);
    setError("");

    const result = await onMerge(primaryCustomer.id, duplicateCustomer.id, trimmedReason, confirmProfilePrecedence, primaryCustomer.version, duplicateCustomer.version);
    setBusy(false);
    if (!result.ok) return setError(result.message);

    onMerged();
  }

  return (
    <div className="admin-dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialogRef} className="admin-dialog card max-w-xl w-full p-6 shadow-2xl rounded-2xl bg-surface border border-line flex flex-col gap-4" role="dialog" aria-modal="true" aria-label="Merge customers">
        <div className="flex items-center justify-between border-b border-line pb-3">
          <div>
            <p className="eyebrow text-amber-900">IDENTITY CONFLICT ASSISTANT</p>
            <h3 className="text-lg font-bold text-ink">Merge Duplicate Profiles</h3>
            <span className="text-xs muted">
              {primaryCustomer.mobile
                ? `Matching Phone: ${primaryCustomer.mobile}`
                : primaryCustomer.email
                ? `Matching Email: ${primaryCustomer.email}`
                : "Duplicate Profile Conflict"}
            </span>
          </div>
          <button type="button" className="btn btn-secondary text-xs py-1 px-2.5" onClick={onClose}>
            ✕ Close
          </button>
        </div>

        {error && <p className="text-xs font-semibold text-danger">{error}</p>}

        <p className="text-xs muted leading-relaxed">
          Existing notes are preserved in the Primary Profile: its note stays first, and the Duplicate&apos;s note follows under “Merged Note” when both profiles have notes. The reason is saved in audit history; the Duplicate Record will be removed.
        </p>

        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-ink" htmlFor="customer-merge-reason">Reason for merging</label>
          <textarea
            id="customer-merge-reason"
            className="input text-xs min-h-20"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            required
            disabled={busy}
            placeholder="Explain how the duplicate identity was verified"
          />
        </div>

        <label className="field-checkbox">
          <input type="checkbox" checked={confirmProfilePrecedence} onChange={(event) => setConfirmProfilePrecedence(event.target.checked)} />
          I reviewed both profiles and confirm keeping the primary profile’s saved defaults and consent.
        </label>

        {/* Side-by-Side Comparison */}
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div className="p-3.5 rounded-xl border border-primary/40 bg-primary/5 flex flex-col gap-1.5">
            <span className="font-bold text-primary uppercase text-[11px] block">PRIMARY RECORD (Target)</span>
            <strong className="text-sm font-bold text-ink">{primaryCustomer.name}</strong>
            <span className="muted font-mono">{primaryCustomer.mobile || "No mobile phone"}</span>
            <span className="muted">{primaryCustomer.email || "No email"}</span>
            <dl>
              <dt>Default address</dt><dd>{[primaryCustomer.streetAddress, primaryCustomer.postalCode, primaryCustomer.city].filter(Boolean).join(", ") || "Unset"}</dd>
              <dt>Fulfillment preference</dt><dd>{primaryCustomer.preferredFulfillmentMethod ?? "Unset"}</dd>
              <dt>Preferred language</dt><dd>{primaryCustomer.preferredLanguage ?? "Unset"}</dd>
              <dt>Marketing consent</dt><dd>{primaryCustomer.marketingConsentStatus ?? "Unavailable"}</dd>
            </dl>
          </div>

          <div className="p-3.5 rounded-xl border border-amber-300 bg-amber-50/60 flex flex-col gap-1.5">
            <span className="font-bold text-amber-900 uppercase text-[11px] block">DUPLICATE RECORD (To Merge)</span>
            <strong className="text-sm font-bold text-ink">{duplicateCustomer.name}</strong>
            <span className="muted font-mono">{duplicateCustomer.mobile || "No mobile phone"}</span>
            <span className="muted">{duplicateCustomer.email || "No email"}</span>
            <dl>
              <dt>Default address</dt><dd>{[duplicateCustomer.streetAddress, duplicateCustomer.postalCode, duplicateCustomer.city].filter(Boolean).join(", ") || "Unset"}</dd>
              <dt>Fulfillment preference</dt><dd>{duplicateCustomer.preferredFulfillmentMethod ?? "Unset"}</dd>
              <dt>Preferred language</dt><dd>{duplicateCustomer.preferredLanguage ?? "Unset"}</dd>
              <dt>Marketing consent</dt><dd>{duplicateCustomer.marketingConsentStatus ?? "Unavailable"}</dd>
            </dl>
          </div>
        </div>

        <div className="profile-actions justify-end gap-2 border-t border-line pt-4">
          <button className="btn btn-secondary text-xs" type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn text-xs font-bold py-2 px-4 shadow-md"
            type="button"
            onClick={() => void handleMerge()}
            disabled={busy || !reason.trim()}
          >
            {busy ? "Merging…" : "🔗 Merge into Single Customer Profile"}
          </button>
        </div>
      </div>
    </div>
  );
}
