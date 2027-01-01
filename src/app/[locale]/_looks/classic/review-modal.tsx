"use client";

import React, { useState } from "react";
import { PenLine, Rocket, CheckCircle2, X } from "lucide-react";
import type { Locale } from "@/lib/format";
import { useAdminDialogFocus } from "@/app/admin/ui/primitives";
import { reviewWords } from "../../_shop/review-words";
import { initialReviewForm, reviewFormAfterClose } from "./review-form-state";

export function ReviewModal({
  locale,
  isOpen,
  onClose,
  onSuccess,
}: {
  locale: Locale;
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}) {
  const [form, setForm] = useState(initialReviewForm);
  const { rating, ratingMissing, displayName, isAnonymous, contact, reviewText, errorMsg, submittedSuccess } = form;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const pending = React.useRef(false);
  const firstStarRef = React.useRef<HTMLButtonElement>(null);

  function updateForm(changes: Partial<typeof initialReviewForm>) {
    setForm((current) => ({ ...current, ...changes }));
  }

  function handleClose() {
    if (pending.current) return;
    setForm(reviewFormAfterClose);
    onClose();
  }

  const dialogRef = useAdminDialogFocus(isOpen, handleClose);

  const overlayRef = React.useRef<HTMLDivElement>(null);

  // A software keyboard can shrink the visual viewport without resizing the layout.
  React.useEffect(() => {
    const viewport = window.visualViewport;
    const overlay = overlayRef.current;
    if (!isOpen || !viewport || !overlay) return;

    const syncViewport = () => {
      overlay.style.height = `${viewport.height}px`;
      overlay.style.top = `${viewport.offsetTop}px`;
    };

    syncViewport();
    viewport.addEventListener("resize", syncViewport);
    viewport.addEventListener("scroll", syncViewport);
    return () => {
      viewport.removeEventListener("resize", syncViewport);
      viewport.removeEventListener("scroll", syncViewport);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const copy = {
    fi: {
      title: "Jaa kokemuksesi",
      subtitle: "Auta muita Satakunnan marjaystäviä kuulemaan kokemuksestasi.",
      step1: "1. Valitse tähtiluokitus",
      step2: "2. Nimesi / Nimimerkki (Julkaistaan)",
      step3: "3. Puhelin tai tilausnumero (Vahvistusta varten, ei julkaista)",
      step4: "4. Kokemuksesi",
      anonymous: "Julkaise arvostelu anonyymisti",
      placeholderName: "Maija V. / Pori",
      placeholderContact: "040 123 4567 tai R-9102",
      placeholderReview: "Kerro marjojen laadusta, noudosta tai toimituksesta...",
      cancel: "Peruuta",
      submit: "Lähetä arvostelu",
      submitting: "Lähetetään...",
      successTitle: "Kiitos arvostelustasi!",
      successBody: "Palautteesi on lähetetty ja julkaistaan henkilökunnan tarkistuksen jälkeen.",
      close: "Sulje",
      ratingLabels: ["", "Heikko", "Välttävä", "Kohtalainen", "Hyvä!", "Erinomainen!"],
      submitError: "Arvostelun lähettäminen epäonnistui. Yritä uudelleen.",
    },
    en: {
      title: "Share Your Experience",
      subtitle: "Help other berry lovers hear about your experience.",
      step1: "1. Select Rating",
      step2: "2. Your Name / Nickname (Public)",
      step3: "3. Phone or Order Ref (For verification, kept private)",
      step4: "4. Your Review",
      anonymous: "Publish this review anonymously",
      placeholderName: "Maija V. / Pori",
      placeholderContact: "040 123 4567 or R-9102",
      placeholderReview: "Tell us about the quality of berries, pickup, or delivery...",
      cancel: "Cancel",
      submit: "Submit Review",
      submitting: "Submitting...",
      successTitle: "Thank you for your review!",
      successBody: "Your feedback has been received and will be displayed after moderation.",
      close: "Close",
      ratingLabels: ["", "Poor", "Fair", "Average", "Good!", "Excellent!"],
      submitError: "Could not submit your review. Please try again.",
    },
  }[locale];

  /** On the press, because the browser's own check of the other fields comes before the submit event. */
  function askRating(event: React.MouseEvent) {
    if (rating) return;
    event.preventDefault();
    updateForm({ ratingMissing: true, errorMsg: "" });
    firstStarRef.current?.focus();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending.current || submittedSuccess) return;
    updateForm({ errorMsg: "" });
    dialogRef.current?.scrollTo({ top: 0 });

    if (!isAnonymous && displayName.trim().length < 2) {
      updateForm({ errorMsg: locale === "fi" ? "Syötä vähintään 2 merkkiä nimeen." : "Name must be at least 2 characters." });
      return;
    }
    if (reviewText.trim().length < 10) {
      updateForm({ errorMsg: locale === "fi" ? "Arvostelutekstin tulee olla vähintään 10 merkkiä." : "Review text must be at least 10 characters." });
      return;
    }

    pending.current = true;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/public/reviews", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          displayName: isAnonymous ? undefined : displayName.trim(),
          isAnonymous,
          rating,
          reviewText: reviewText.trim(),
          contact: contact.trim() || undefined,
          publicationAcknowledgement: true,
          locale,
        }),
      });

      await res.json();
      if (!res.ok) throw new Error(copy.submitError);

      updateForm({ submittedSuccess: true });
      if (onSuccess) onSuccess();
    } catch (err: unknown) {
      updateForm({ errorMsg: err instanceof Error ? err.message : copy.submitError });
    } finally {
      pending.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <div ref={overlayRef} className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4" role="presentation">
      <div ref={dialogRef} className="bg-[var(--store-surface)] text-[var(--store-ink)] border border-[var(--store-line)] rounded-2xl shadow-2xl max-w-lg w-full max-h-full overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-5 relative animate-in fade-in zoom-in-95" role="dialog" aria-modal="true" aria-labelledby="storefront-review-title" tabIndex={-1}>
        <button
          type="button"
          className="absolute top-4 right-4 text-[var(--store-muted)] hover:text-[var(--store-ink)] p-1 rounded-full hover:bg-[var(--store-surface-muted)] transition-colors cursor-pointer"
          onClick={handleClose}
          disabled={isSubmitting}
          aria-label={copy.close}
        >
          <X className="w-5 h-5" />
        </button>

        {submittedSuccess ? (
          <div className="py-6 text-center space-y-3">
            <div className="w-12 h-12 rounded-full bg-[var(--store-primary-soft)] text-[var(--forest)] mx-auto flex items-center justify-center">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h2 id="storefront-review-title" className="text-xl font-extrabold text-[var(--store-ink)]">{copy.successTitle}</h2>
            <p className="text-sm muted max-w-xs mx-auto">{copy.successBody}</p>
            <button
              type="button"
              className="btn btn-accent text-white font-semibold text-sm px-6 py-2 rounded-full mt-4"
              onClick={handleClose}
            >
              {copy.close}
            </button>
          </div>
        ) : (
          <>
            <div>
              <div className="flex items-center gap-2 pr-8">
                <PenLine className="w-5 h-5 text-[var(--forest)]" />
                <h2 id="storefront-review-title" className="text-xl font-extrabold text-[var(--store-ink)]">{copy.title}</h2>
              </div>
              <p className="text-xs muted mt-1">{copy.subtitle}</p>
            </div>

            {errorMsg && (
              <div role="alert" className="p-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-lg font-medium">
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4 text-left">
              {/* Star Rating Selection */}
              <div>
                <p id="review-modal-rating" className="block text-xs font-bold text-[var(--store-ink)] mb-1.5">
                  {copy.step1}
                </p>
                <div className="flex items-center gap-2" role="group" aria-labelledby="review-modal-rating" aria-describedby={ratingMissing ? "review-modal-rating-error" : undefined}>
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      ref={star === 1 ? firstStarRef : undefined}
                      type="button"
                      className={`text-2xl transition-transform ${
                        rating >= star ? "scale-110 text-amber-500" : "text-slate-300 hover:text-amber-400"
                      }`}
                      onClick={() => updateForm({ rating: star, ratingMissing: false })}
                      aria-label={`${star}/5 (${copy.ratingLabels[star]})`}
                      aria-pressed={rating === star}
                    >
                      ★
                    </button>
                  ))}
                  {rating > 0 && <span className="text-xs font-bold text-[var(--store-ink)] ml-2">
                     {rating}/5 ({copy.ratingLabels[rating]})
                  </span>}
                  {ratingMissing && <span id="review-modal-rating-error" role="alert" className="text-sm font-bold text-[var(--form-control-error-border)] ml-2">{reviewWords[locale].chooseRating}</span>}
                </div>
              </div>

              {/* Name */}
              <div className="space-y-1.5">
                {/* Read aloud when the name field and the fixed name change places, as in the shared form. */}
                <div aria-live="polite" className="space-y-1.5">
                  {isAnonymous ? (
                    <>
                      <p className="text-xs font-bold text-[var(--store-ink)]">{copy.step2}</p>
                      <p className="text-xs muted">{reviewWords[locale].nameHidden}</p>
                      <p className="text-sm font-bold border border-[var(--store-line)] bg-[var(--store-surface-muted)] rounded-xl p-3 text-[var(--store-ink)]">{reviewWords[locale].anonymous}</p>
                    </>
                  ) : (
                    <>
                      <label htmlFor="review-modal-name" className="block text-xs font-bold text-[var(--store-ink)]">
                        {copy.step2}
                      </label>
                      <input
                        id="review-modal-name"
                        type="text"
                        required
                        minLength={2}
                        maxLength={80}
                        className="w-full text-sm border border-[var(--store-line)] bg-[var(--store-surface)] rounded-xl p-3 text-[var(--store-ink)] focus:outline-none focus:border-[var(--store-focus)] focus:ring-1 focus:ring-[var(--store-focus)] transition-all"
                        placeholder={copy.placeholderName}
                        value={displayName}
                        onChange={(e) => updateForm({ displayName: e.target.value })}
                      />
                    </>
                  )}
                </div>
                <label className="flex items-center gap-2.5 text-xs text-[var(--store-ink)] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={isAnonymous}
                    onChange={(e) => updateForm({ isAnonymous: e.target.checked })}
                    className="w-4 h-4 rounded accent-[var(--forest)] cursor-pointer"
                  />
                  <span>{copy.anonymous}</span>
                </label>
              </div>

              {/* Phone / Reference */}
              <div className="space-y-1.5">
                <label htmlFor="review-modal-contact" className="block text-xs font-bold text-[var(--store-ink)]">
                  {copy.step3}
                </label>
                <input
                  id="review-modal-contact"
                  type="text"
                  className="w-full text-sm border border-[var(--store-line)] bg-[var(--store-surface)] rounded-xl p-3 text-[var(--store-ink)] focus:outline-none focus:border-[var(--store-focus)] focus:ring-1 focus:ring-[var(--store-focus)] transition-all"
                  placeholder={copy.placeholderContact}
                  value={contact}
                  onChange={(e) => updateForm({ contact: e.target.value })}
                />
              </div>

              {/* Review Text */}
              <div className="space-y-1.5">
                <label htmlFor="review-modal-text" className="block text-xs font-bold text-[var(--store-ink)]">
                  {copy.step4}
                </label>
                <textarea
                  id="review-modal-text"
                  required
                  minLength={10}
                  maxLength={2000}
                  rows={4}
                  className="w-full text-sm border border-[var(--store-line)] bg-[var(--store-surface)] rounded-xl p-3 text-[var(--store-ink)] focus:outline-none focus:border-[var(--store-focus)] focus:ring-1 focus:ring-[var(--store-focus)] transition-all leading-relaxed"
                  placeholder={copy.placeholderReview}
                  value={reviewText}
                  onChange={(e) => updateForm({ reviewText: e.target.value })}
                />
              </div>

              <p id="review-modal-permission" className="pt-1 text-xs font-semibold leading-snug text-[var(--store-ink)]">{reviewWords[locale].permission}</p>

              <div className="flex flex-col min-[400px]:flex-row min-[400px]:items-center justify-end gap-3 pt-4 border-t border-[var(--store-line)]">
                <button
                  type="button"
                  className="btn btn-secondary text-xs font-bold px-5 py-2.5 rounded-full"
                  onClick={handleClose}
                  disabled={isSubmitting}
                >
                  {copy.cancel}
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  aria-describedby="review-modal-permission"
                  onClick={askRating}
                  className="btn btn-accent text-white font-bold text-xs px-6 py-2.5 rounded-full shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <Rocket className="w-3.5 h-3.5" />
                  {isSubmitting ? copy.submitting : copy.submit}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
