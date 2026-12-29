"use client";

import { useEffect, useMemo, useState } from "react";
import { CircleCheck, FileQuestion, Plus } from "lucide-react";
import { readAdminResponse } from "@/app/admin/shared/admin-response";
import { permissionLabel } from "@/lib/permissions";
import { AdminConfirmDialog } from "../presentation";
import { formatAdminQueryError } from "../shared/admin-query-result";
import { FALLBACK_ORDER_SOURCES, getAdminOrderSources } from "../shared/reference-data-cache";
import { useAdminListAddress, useAdminListData, useOpenRecord } from "../shared/use-admin-list";
import { useLeavingPage } from "../shared/use-leaving-page";
import { AdminBadge, AdminButton, AdminButtonLink, AdminField, AdminSelect } from "../ui/admin-controls";
import { AdminHeaderActions } from "../ui/admin-header-actions";
import { AdminList, AdminListPreview, AdminListState } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { EditReviewModal } from "./dialogs/edit-review-modal";
import { ImportReviewModal } from "./dialogs/import-review-modal";
import { LinkIdentityModal } from "./dialogs/link-identity-modal";
import { PublicationIdentityModal } from "./dialogs/publication-identity-modal";
import { ReviewPreview, ReviewStars, ReviewStatus, reviewDate, reviewerName, type Review, type ReviewDialog, type ReviewDraft, type ReviewPermissions } from "./review-preview";
import { REVIEWS_ADDRESS, reviewsRequestPath, type ReviewView } from "./url-state";
import "./reviews.css";

/** The counts cover the whole shop, not the search. */
type ReviewPage = { items: Review[]; total: number; summary?: Record<ReviewView, number> };

const VIEW_LABELS: Record<ReviewView, string> = { pending: "To decide", approved: "Published", featured: "Featured", rejected: "Rejected", all: "All" };
const REJECTION_REASONS = { SPAM: "Spam", PROFANITY: "Bad language", UNRELATED: "Not about the shop", COMPETITOR: "From a competitor", OTHER: "Another reason" };

/** Reads `{ data: { visible } }` from GET/PUT /api/admin/reviews/visibility; null when the response has no answer. */
export function readReviewsVisibility(body: unknown): boolean | null {
  const visible = (body as { data?: { visible?: unknown } } | null)?.data?.visible;
  return typeof visible === "boolean" ? visible : null;
}

/** Sends one change and never throws: it returns the data, or why it failed. */
async function sendReview(method: "POST" | "PATCH" | "DELETE", body: Record<string, unknown> | string) {
  try {
    const response = await fetch(`/api/admin/reviews${typeof body === "string" ? `?id=${encodeURIComponent(body)}` : ""}`, typeof body === "string" ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const answer = await response.json().catch(() => null);
    if (response.ok && answer?.data) return { data: answer.data as Review };
    return { failure: String(answer?.message || "The server refused the change. Try again.") };
  } catch {
    return { failure: "The server could not be reached, so it is not known if the change was saved. Reload the page to check." };
  }
}

export function ReviewsWorkspace({ canCreate, canReadVisibility = false, canOpenSettings = false, ...permissions }: ReviewPermissions & {
  canCreate: boolean;
  /** The storefront visibility state needs `reviews.visibility`; its Settings link needs `settings.read` (#604 C7). */
  canReadVisibility?: boolean;
  canOpenSettings?: boolean;
}) {
  const [latest, change] = useAdminListAddress(REVIEWS_ADDRESS);
  // Text that is not saved, with the address it was written at. When the address moves on, by a click or by Back, the page stays there until the person decides.
  const [draft, setDraft] = useState<(ReviewDraft & { address: typeof latest }) | null>(null);
  const moved = draft !== null && latest.open !== draft.address.open;
  const unsaved = draft !== null && draft.text !== draft.saved;
  const leaving = moved && unsaved;
  if (moved && !leaving) setDraft(null);
  // The list corrects a page that is gone, and "Keep writing" must not go back to it.
  if (draft && !moved && latest.page !== draft.address.page) setDraft({ ...draft, address: latest });
  const address = leaving ? draft.address : latest;
  const { leavingTo, leave, stay } = useLeavingPage(unsaved);
  const list = useAdminListData<ReviewPage>(reviewsRequestPath(address), "reviews-list", "Reviews");
  const row = list.data?.items.find(({ id }) => id === address.open);
  // A link can name a review on another page, and a change can move the open review out of the view.
  const detail = useAdminListData<{ review: Review; season: Review["season"] }>(address.open && list.data && !row ? `/api/admin/reviews?id=${encodeURIComponent(address.open)}` : null, "reviews-detail", "The review");
  const detailReview = useMemo(() => detail.data && { ...detail.data.review, season: detail.data.season }, [detail.data]);
  const review = useOpenRecord(row ?? detailReview, address.open, detail.failure !== null);

  const [dialog, setDialog] = useState<ReviewDialog | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [rejectionReason, setRejectionReason] = useState("SPAM");
  const [sources, setSources] = useState(FALLBACK_ORDER_SOURCES);
  // Unknown until the visibility API answers; staff without access never see a guessed state.
  const [visible, setVisible] = useState<boolean | null>(null);

  useEffect(() => { void getAdminOrderSources().then((loaded) => { if (loaded) setSources(loaded); }); }, []);
  useEffect(() => {
    if (!canReadVisibility) return;
    fetch("/api/admin/reviews/visibility")
      .then((response) => (response.ok ? readAdminResponse(response) : null))
      .then((body) => setVisible(readReviewsVisibility(body)))
      .catch(() => {});
  }, [canReadVisibility]);

  function open(id: string) {
    setError("");
    setDialog(null);
    change({ open: id });
  }

  function finish(done: string) {
    setDialog(null);
    setError("");
    list.reload();
    detail.reload();
    window.dispatchEvent(new Event("metsanilo:reviews-updated"));
    showAdminToast(done);
  }

  async function update(patch: Record<string, unknown>, done: string) {
    if (!review) return false;
    setBusy(true);
    setError("");
    const { failure } = await sendReview("PATCH", { id: review.id, ...patch });
    setBusy(false);
    if (failure) { setError(failure); setDialog(null); return false; }
    // A decision ends the work on this review, and it leaves most views.
    if (patch.status) change({ open: "" });
    finish(done);
    return true;
  }

  async function remove(id: string) {
    const { failure } = await sendReview("DELETE", id);
    if (failure) { setError(failure); setDialog(null); return; }
    setDraft(null);
    change({ open: "" });
    finish("Review deleted for good");
  }

  async function add(input: Record<string, unknown>) {
    const { data, failure } = await sendReview("POST", input);
    if (!data) return failure;
    setAdding(false);
    change({ view: "pending", q: "", filters: { rating: "" }, open: data.id });
    finish("Review added");
  }

  const { canModerate, canFeature } = permissions;
  const summary = list.latest?.summary;
  const missing = detail.failure?.code === "NOT_FOUND";
  return (
    <main className="contents">
      {canCreate && <AdminHeaderActions><AdminButton className="ui-header-new" icon={<Plus aria-hidden="true" />} onClick={() => setAdding(true)}><span>Add a review</span></AdminButton></AdminHeaderActions>}
      <AdminList
        one="review"
        many="reviews"
        views={REVIEWS_ADDRESS.views.map((id) => ({ id, label: VIEW_LABELS[id], count: summary?.[id] }))}
        view={address.view}
        search={{ label: "Reviewer, order or text", value: latest.q }}
        filters={[{ name: "rating", label: "Rating", value: address.filters.rating, options: REVIEWS_ADDRESS.filters.rating.map((value) => ({ value, label: value === "1" ? "1 star" : `${value} stars` })) }]}
        rows={list.data?.items ?? null}
        total={list.data?.total ?? 0}
        page={address.page}
        pageSize={address.pageSize}
        failure={list.failure}
        onRetry={list.retry}
        onChange={(next) => { if (next.open && !next.page) open(next.open); else change(next); }}
        rowId={({ id }) => id}
        columns={[
          { id: "reviewer", label: "Reviewer", width: "22%", cell: (item) => <><strong>{reviewerName(item)}</strong><small>{reviewDate(item.createdAt)}</small></> },
          { id: "rating", label: "Rating", width: "104px", cell: (item) => <ReviewStars rating={item.rating} /> },
          { id: "text", label: "Review", cell: (item) => <span className="ui-list-line">{item.displayText || item.originalText}</span> },
          address.view === "all"
            ? { id: "status", label: "Status", width: "20%", cell: (item) => <ReviewStatus review={item} /> }
            : { id: "buyer", label: "Buyer", width: "20%", cell: (item) => item.verifiedBuyer ? <AdminBadge icon={<CircleCheck aria-hidden="true" />}>Verified buyer</AdminBadge> : <small>Not matched</small> },
        ]}
        phoneRow={(item) => <><span className="ui-list-phone-first"><strong>{reviewerName(item)}</strong><ReviewStars rating={item.rating} /></span><span>{item.displayText || item.originalText}</span></>}
        empty={address.view === "pending"
          ? { title: "Every review is decided", text: "New reviews from the shop come here before anybody else sees them.", action: <AdminButton onClick={() => change({ view: "approved" })}>See published reviews</AdminButton> }
          : { title: address.view === "all" ? "No reviews yet" : `No ${VIEW_LABELS[address.view].toLowerCase()} reviews`, text: address.view === "featured" ? "Open a published review and choose Feature to show it on the home page." : "Reviews come here after a decision.", action: address.view !== "all" && <AdminButton onClick={() => change({ view: "pending" })}>See reviews to decide</AdminButton> }}
        notice={<>
          {!canModerate && !canFeature && <AdminNote kind="information" id="reviews-view-only" title="You can look, but not change reviews." text={`Ask an admin for the permission “${permissionLabel("reviews.moderate")}”.`} />}
          {visible === false && <AdminNote kind="information" id="reviews-hidden" title="Reviews are hidden in the shop." text="Published reviews show when they are turned on again." action={canOpenSettings && <AdminButtonLink size="small" href="/admin/settings">Settings</AdminButtonLink>} />}
        </>}
        openId={address.open}
        preview={address.open && (review
          ? <ReviewPreview key={review.id} review={review} sources={sources} permissions={permissions} busy={busy} error={error} draft={draft} onDraft={(next) => setDraft((current) => next ? { ...next, address } : current === draft ? null : current)} onUpdate={update} onDialog={(next) => { setError(""); setDialog(next); }} onClose={() => open("")} />
          : detail.failure && <AdminListPreview id={address.open} title="Review" onClose={() => open("")}>
            <AdminListState icon={<FileQuestion aria-hidden="true" />} title={missing ? "This review does not exist" : "The review did not load"} text={missing || !detail.failure ? "It may have been deleted." : formatAdminQueryError(detail.failure, "The review did not load")}>{missing ? <AdminButton onClick={() => open("")}>Back to reviews</AdminButton> : <AdminButton kind="main" onClick={detail.retry}>Try again</AdminButton>}</AdminListState>
          </AdminListPreview>)}
      />

      {(leaving || leavingTo !== null) && <AdminConfirmDialog open title="Leave without saving?" description="The text you wrote is not saved." confirmLabel="Discard the text" cancelLabel="Keep writing" destructive onCancel={() => { stay(); if (leaving) change(draft.address); }} onConfirm={() => { setDraft(null); leave(); }} />}
      {adding && <ImportReviewModal sources={sources} onClose={() => setAdding(false)} onSubmit={add} />}
      {review && dialog === "approve" && <AdminConfirmDialog open title="Publish this review?" description={visible === false ? "Reviews are hidden in the shop now, so it shows when they are turned on again." : "Everybody can read it in the shop."} confirmLabel="Publish" onCancel={() => setDialog(null)} onConfirm={async () => { await update({ status: "APPROVED" }, "Review published"); }}>
        <p>“{review.displayText || review.originalText}”</p>
        <p>Shown as {review.isAnonymous ? "anonymous" : reviewerName(review)}.</p>
      </AdminConfirmDialog>}
      {review && dialog === "reject" && <AdminConfirmDialog open title="Reject this review?" description="It does not show in the shop. You can publish it later." confirmLabel="Reject" onCancel={() => setDialog(null)} onConfirm={async () => { await update({ status: "REJECTED", rejectionReason }, "Review rejected"); }}>
        <AdminField label="Reason">{(control) => <AdminSelect {...control} value={rejectionReason} onChange={(event) => setRejectionReason(event.target.value)}>{Object.entries(REJECTION_REASONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</AdminSelect>}</AdminField>
      </AdminConfirmDialog>}
      {review && dialog === "delete" && <AdminConfirmDialog open title="Delete this review for good?" description={`The review by ${reviewerName(review)} cannot be brought back. Reject it instead to keep its history.`} confirmLabel="Delete for good" destructive onCancel={() => setDialog(null)} onConfirm={() => remove(review.id)} />}
      {review && dialog === "edit" && <EditReviewModal review={review} onClose={() => setDialog(null)} onSaved={() => finish("Review saved")} />}
      {review && dialog === "identity" && <PublicationIdentityModal review={review} sources={sources} onClose={() => setDialog(null)} onSaved={(updated) => finish(updated.isAnonymous ? "Reviewer is now anonymous" : "Reviewer name saved. Decide the review again.")} />}
      {review && dialog === "link" && <LinkIdentityModal review={review} onClose={() => setDialog(null)} onLinked={() => finish("Review linked")} />}
    </main>
  );
}
