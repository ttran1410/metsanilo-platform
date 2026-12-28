"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { useAdminDialogFocus } from "../../presentation";
import type { FALLBACK_ORDER_SOURCES } from "../../shared/reference-data-cache";

export function ImportReviewModal({ sources, onClose, onSubmit }: { sources: typeof FALLBACK_ORDER_SOURCES; onClose: () => void; /** Returns why the review was not added, or nothing. */ onSubmit: (review: Record<string, unknown>) => Promise<string | undefined> }) {
  const dialogRef = useAdminDialogFocus(true, onClose);
  const [verified, setVerified] = useState(true);
  const [anonymous, setAnonymous] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    const displayName = (form.get("displayName") as string)?.trim();
    const rating = Number(form.get("rating"));
    const originalText = (form.get("originalText") as string)?.trim();
    const orderId = (form.get("orderId") as string)?.trim() || undefined;
    const verifiedBuyer = form.get("verifiedBuyer") === "on";
    const isAnonymous = form.get("isAnonymous") === "on";
    const source = (form.get("acknowledgementSource") as string)?.trim() || undefined;
    const publicationConsentNote = (form.get("publicationConsentNote") as string)?.trim() || undefined;

    if (verifiedBuyer && (!orderId || !orderId.trim())) {
      setError("Order Reference, Phone, Facebook Profile, or Email proof is required when marking as Verified Buyer.");
      return;
    }

    const failure = await onSubmit({
      displayName,
      reviewerName: displayName,
      isAnonymous,
      rating,
      originalText,
      orderId,
      verifiedBuyer,
      acknowledgementSource: source,
      publicationConsentNote,
    });
    if (failure) setError(failure);
  }

  return (
    <div className="admin-dialog-backdrop">
      <div ref={dialogRef} className="admin-dialog card manual-review-dialog space-y-4 animate-in fade-in zoom-in-95" role="dialog" aria-modal="true" aria-label="Add a review">
        <div className="manual-review-dialog-header flex items-center justify-between gap-4 border-b border-line">
          <div>
            <span className="eyebrow">Reviews</span>
            <h2 className="text-base font-bold text-ink">Add a review</h2>
          </div>
          <button
            type="button"
            aria-label="Close"
            className="text-ink/60 hover:text-ink font-bold text-lg p-1"
            onClick={() => onClose()}
          >
            <X aria-hidden="true" />
          </button>
        </div>

        {error && (
          <div role="alert" className="p-3 text-xs font-bold rounded-xl bg-rose-100 text-rose-900 border border-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={(e) => void submit(e)} className="space-y-4">
          <label className="field text-xs">
            <span className="font-semibold text-ink">Reviewer Name</span>
            <input
              name="displayName"
              required
              minLength={2}
              className="text-xs"
              placeholder="e.g. Maija Virtanen"
            />
            <small>
              {anonymous ? "Kept private and visible only to staff." : "Published with the review."}
            </small>
          </label>

          <label className="field-checkbox manual-review-choice text-xs">
            <input
              name="isAnonymous"
              type="checkbox"
              checked={anonymous}
              onChange={(e) => setAnonymous(e.target.checked)}
            />
            <span>
              <strong>Anonymous publication</strong>
              <small>Hide the reviewer name on the storefront while retaining it for staff.</small>
            </span>
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="field text-xs">
              <span className="font-semibold text-ink">Rating</span>
              <select name="rating" required defaultValue="5" className="text-xs font-bold">
                <option value="5">5 — Excellent</option>
                <option value="4">4 — Very good</option>
                <option value="3">3 — Good</option>
                <option value="2">2 — Fair</option>
                <option value="1">1 — Poor</option>
              </select>
            </label>

            <label className="field text-xs">
              <span className="font-semibold text-ink">Consent Source</span>
              <select name="acknowledgementSource" required defaultValue={sources[0]?.key ?? "WHATSAPP"} className="text-xs font-bold">
                {sources.map((src) => (
                  <option key={src.key} value={src.key}>
                    {src.labelEn || src.key}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="field text-xs">
            <span className="font-semibold text-ink">
              Order Ref / Facebook / Phone
            </span>
            <input
              name="orderId"
              required={verified}
              className="text-xs"
              placeholder="e.g. H-A1B2C, 0401234567, name@example.fi, facebook.com/profile.php?id=…"
            />
          </label>

          <label className="field text-xs">
            <span className="font-semibold text-ink">Publication Consent Note</span>
            <textarea
              name="publicationConsentNote"
              required
              minLength={2}
              maxLength={500}
              rows={2}
              className="text-xs"
              placeholder="Record how the reviewer approved this publication identity choice."
            />
          </label>

          <label className="field text-xs">
            <span className="font-semibold text-ink">Customer Feedback Quote</span>
            <textarea
              name="originalText"
              required
              minLength={10}
              maxLength={2000}
              rows={3}
              className="manual-review-quote text-xs"
              placeholder="Kiitos mahtavista marjoista! Toriparkin nouto sujui loistavasti..."
            />
          </label>

          <label className="field-checkbox manual-review-choice text-xs">
            <input
              name="verifiedBuyer"
              type="checkbox"
              checked={verified}
              onChange={(e) => setVerified(e.target.checked)}
            />
            <span>
              <strong>Verified buyer</strong>
              <small>Requires an order reference or contact proof.</small>
            </span>
          </label>

          <div className="manual-review-actions">
            <button
              type="button"
              className="btn btn-secondary text-xs font-semibold py-2 px-4"
              onClick={() => onClose()}
            >
              Cancel
            </button>
            <button type="submit" className="btn text-xs font-bold py-2 px-4 shadow-xs">
              Add review
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
