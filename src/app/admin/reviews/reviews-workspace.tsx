"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { FileQuestion, Plus } from "lucide-react";
import { readAdminResponse } from "@/app/admin/shared/admin-response";
import { permissionLabel } from "@/lib/permissions";
import { AdminConfirmDialog } from "../presentation";
import { formatAdminQueryError } from "../shared/admin-query-result";
import { FALLBACK_ORDER_SOURCES, getAdminOrderSources } from "../shared/reference-data-cache";
import { useAdminListAddress, useAdminListData, useOpenRecord } from "../shared/use-admin-list";
import { useListDraft } from "../shared/use-list-draft";
import { AdminButton, AdminButtonLink } from "../ui/admin-controls";
import { AdminHeaderActions } from "../ui/admin-header-actions";
import { AdminList, AdminListPreview, AdminListState, usePhone } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { BuyerBadge, isWaiting } from "./review-buyer";
import { AddReviewDialog, EditReviewDialog, LinkBuyerDialog, PublicNameDialog, PublishDialog, RejectDialog } from "./review-dialogs";
import { ReviewPreview, ReviewStars, ReviewStatus, draftedText, reviewDate, reviewerName, type Review, type ReviewDialog, type ReviewDraft, type ReviewPermissions } from "./review-preview";
import { loadReview, readCopy, readDetail, sendReview, type ReviewDetail, type ReviewRefusal } from "./review-requests";
import { REVIEWS_ADDRESS, reviewsRequestPath, type ReviewView } from "./url-state";
import "./reviews.css";

/** The counts cover the whole shop, not the search. */
type ReviewPage = { items: Review[]; total: number; summary?: Record<ReviewView, number> };

const VIEW_LABELS: Record<ReviewView, string> = { pending: "To decide", approved: "Published", featured: "Featured", rejected: "Rejected", all: "All" };

/** Reads `{ data: { visible } }` from GET/PUT /api/admin/reviews/visibility; null when the response has no answer. */
export function readReviewsVisibility(body: unknown): boolean | null {
  const visible = (body as { data?: { visible?: unknown } } | null)?.data?.visible;
  return typeof visible === "boolean" ? visible : null;
}

/** The publishing names the order that the popup showed, or that there was none, so nobody publishes with another one (#1216). */
const foundBuyer = ({ match }: Review, verified: boolean) => match && { foundOrderId: match.kind === "FOUND" ? match.orderId : null, ...(match.kind === "FOUND" && !verified && { verifiedBuyer: false }) };

export function ReviewsWorkspace({ canCreate, canChooseBuyer = false, canReadVisibility = false, canOpenSettings = false, ...permissions }: ReviewPermissions & {
  canCreate: boolean;
  /** Who bought the berries is chosen from orders and customers, so it needs `orders.read` and `customers.read` (#1216). */
  canChooseBuyer?: boolean;
  /** The storefront visibility state needs `reviews.visibility`; its Settings link needs `settings.read` (#604 C7). */
  canReadVisibility?: boolean;
  canOpenSettings?: boolean;
}) {
  const [latest, change] = useAdminListAddress(REVIEWS_ADDRESS);
  const { address, draft, onDraft, drop, question } = useListDraft<ReviewDraft, typeof latest>(latest, change);
  const list = useAdminListData<ReviewPage>(reviewsRequestPath(address), "reviews-list", "Reviews");
  const row = list.data?.items.find(({ id }) => id === address.open);
  // A link can name a review on another page, and a change can move the open review out of the view.
  const detail = useAdminListData<ReviewDetail>(address.open && list.data && !row ? `/api/admin/reviews?id=${encodeURIComponent(address.open)}` : null, "reviews-detail", "The review");
  const detailReview = useMemo(() => detail.data && readDetail(detail.data), [detail.data]);
  const review = useOpenRecord(row ?? detailReview, address.open, detail.failure !== null);

  const phone = usePhone();
  // With the review as it was when the popup opened: the person decides on what the popup shows, not on what loads behind it.
  const [opened, setOpened] = useState<{ dialog: ReviewDialog; review: Review } | null>(null);
  const asked = opened && opened.review.id === review?.id ? opened.review : null;
  const dialog = asked && opened!.dialog;
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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

  // The title says which review is open now. The address, and so the preview, can change a moment after the decision.
  const decidedNext = useRef("");
  useEffect(() => {
    if (!decidedNext.current || review?.id !== decidedNext.current) return;
    decidedNext.current = "";
    document.querySelector<HTMLElement>(".ui-list-preview h2")?.focus();
  }, [review?.id]);

  function open(id: string) {
    setError("");
    setOpened(null);
    change({ open: id });
  }

  function finish(done: string) {
    setOpened(null);
    setError("");
    reload();
    window.dispatchEvent(new Event("metsanilo:reviews-updated"));
    showAdminToast(done);
  }

  function reload() {
    list.reload();
    detail.reload();
  }

  /** What is on the screen may be old, whatever the reason was, so it loads again. */
  function refuse({ failure, conflict }: ReviewRefusal) {
    setError(conflict ? `${failure} Check the latest version, then try again.` : failure);
    setOpened(null);
    reload();
  }

  async function update(patch: Record<string, unknown>, done: string) {
    const read = asked ?? review;
    if (!read) return false;
    setBusy(true);
    setError("");
    const answer = await sendReview("PATCH", { ...readCopy(read), ...patch });
    setBusy(false);
    if (!answer.data) { refuse(answer); return false; }
    finish(done);
    return true;
  }

  async function saveDraft({ field, text, saved, updatedAt }: ReviewDraft) {
    if (!review) return;
    setBusy(true);
    setError("");
    // Another change to the review does not matter, but a text that somebody else wrote meanwhile does.
    const answer = await sendReview("PATCH", { ...readCopy(draftedText(review, field) === saved ? review : { id: review.id, updatedAt }), [field]: text });
    if (answer.data) {
      onDraft(null);
      finish(field === "displayText" ? "Published text saved" : "Reply saved");
    } else {
      const now = answer.conflict ? await loadReview(review.id) : null;
      refuse(answer);
      // The person is told about the change, so the next Save is made on it. Not when they left the text meanwhile.
      if (now && new URLSearchParams(window.location.search).get("open") === review.id) {
        onDraft({ field, text, saved: draftedText(now, field), updatedAt: now.updatedAt });
        setError(`${answer.failure} Your text is kept. Check the latest version, then save again.`);
      }
    }
    setBusy(false);
  }

  /** The next review opens, so the queue is read from top to bottom. A phone goes back to the list. */
  async function decide(patch: Record<string, unknown>, done: string) {
    const rows = list.data?.items ?? [];
    const place = rows.findIndex(({ id }) => id === address.open);
    const next = phone || place < 0 ? undefined : rows[place + 1] ?? rows[place - 1];
    if (!await update(patch, done)) return;
    decidedNext.current = next?.id ?? "";
    change({ open: next?.id ?? "" });
  }

  async function remove(read: Review) {
    const answer = await sendReview("DELETE", readCopy(read));
    if (!answer.data) return refuse(answer);
    drop();
    change({ open: "" });
    finish("Review deleted for good");
  }

  function added({ id }: Review) {
    setAdding(false);
    change({ view: "pending", q: "", filters: { rating: "", verified: "" }, open: id });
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
        filters={[{ name: "rating", label: "Rating", value: address.filters.rating, options: REVIEWS_ADDRESS.filters.rating.map((value) => ({ value, label: value === "1" ? "1 star" : `${value} stars` })) }, { name: "verified", label: "Buyer", value: address.filters.verified, options: [{ value: "true", label: "Verified buyer" }, { value: "false", label: "Not matched" }] }]}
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
            : { id: "buyer", label: "Buyer", width: "20%", cell: (item) => <BuyerBadge review={item} /> },
        ]}
        phoneRow={(item) => <><span className="ui-list-phone-first"><strong>{reviewerName(item)}</strong><ReviewStars rating={item.rating} /></span><span>{item.displayText || item.originalText}</span>{isWaiting(item) && <span><BuyerBadge review={item} /></span>}</>}
        empty={address.view === "pending"
          ? { done: true, title: "All reviews are decided", text: "New reviews appear here, and the number shows in the menu.", action: <AdminButton onClick={() => change({ view: "approved" })}>See published</AdminButton> }
          : { title: address.view === "all" ? "No reviews yet" : `No ${VIEW_LABELS[address.view].toLowerCase()} reviews`, text: address.view === "featured" ? "Open a published review and choose Feature to show it on the home page." : "Reviews come here after a decision.", action: address.view !== "all" && <AdminButton onClick={() => change({ view: "pending" })}>See reviews to decide</AdminButton> }}
        notice={<>
          {!canModerate && !canFeature && <AdminNote kind="information" id="reviews-view-only" title="You can look, but not change reviews." text={`Ask an admin for the permission “${permissionLabel("reviews.moderate")}”.`} />}
          {visible === false && <AdminNote kind="information" id="reviews-hidden" title="Reviews are hidden in the shop." text="Published reviews show when they are turned on again." action={canOpenSettings && <AdminButtonLink size="small" href="/admin/settings">Settings</AdminButtonLink>} />}
        </>}
        openId={address.open}
        preview={address.open && (review
          ? <ReviewPreview review={review} sources={sources} permissions={permissions} busy={busy} error={error} draft={draft} onDraft={onDraft} onUpdate={update} onSaveDraft={(written) => void saveDraft(written)} onDialog={(next) => { setError(""); setOpened({ dialog: next, review }); }} onOpen={open} onClose={() => open("")} />
          : detail.failure && <AdminListPreview id={address.open} title="Review" onClose={() => open("")}>
            <AdminListState icon={<FileQuestion aria-hidden="true" />} title={missing ? "This review does not exist" : "The review did not load"} text={missing || !detail.failure ? "It may have been deleted." : formatAdminQueryError(detail.failure, "The review did not load")}>{missing ? <AdminButton onClick={() => open("")}>Back to reviews</AdminButton> : <AdminButton kind="main" onClick={detail.retry}>Try again</AdminButton>}</AdminListState>
          </AdminListPreview>)}
      />

      {question && <AdminConfirmDialog open title="Leave without saving?" description="The text you wrote is not saved." confirmLabel="Discard the text" cancelLabel="Keep writing" destructive onCancel={question.onStay} onConfirm={question.onDiscard} />}
      {adding && <AddReviewDialog sources={sources} canChooseBuyer={canChooseBuyer} onClose={() => setAdding(false)} onSaved={added} />}
      {asked && dialog === "approve" && <PublishDialog review={asked} hidden={visible === false} busy={busy} onClose={() => setOpened(null)} onPublish={(verified) => void decide({ status: "APPROVED", ...foundBuyer(asked, verified) }, visible === false ? "Review published" : phone ? "Review is on the shop page" : `Review by ${reviewerName(asked)} is on the shop page`)} />}
      {asked && dialog === "reject" && <RejectDialog busy={busy} onClose={() => setOpened(null)} onReject={(rejectionReason) => void decide({ status: "REJECTED", rejectionReason }, "Review rejected")} />}
      {asked && dialog === "delete" && <AdminConfirmDialog open title="Delete this review for good?" description={`The review by ${reviewerName(asked)} cannot be brought back. ${asked.status === "APPROVED" || asked.status.startsWith("PENDING") ? "Reject it instead to keep its history." : "Visitors do not see it now, so you can also leave it as it is to keep its history."}`} confirmLabel="Delete for good" destructive onCancel={() => setOpened(null)} onConfirm={() => remove(asked)} />}
      {asked && dialog === "edit" && <EditReviewDialog review={asked} sources={sources} canChooseBuyer={canChooseBuyer} onRefused={reload} onClose={() => setOpened(null)} onSaved={() => finish("Review saved")} />}
      {asked && dialog === "identity" && <PublicNameDialog review={asked} sources={sources} onRefused={reload} onClose={() => setOpened(null)} onSaved={(updated) => finish(updated.isAnonymous ? "Reviewer is now anonymous" : "Reviewer name saved. Decide the review again.")} />}
      {asked && dialog === "link" && <LinkBuyerDialog review={asked} onRefused={reload} onClose={() => setOpened(null)} onLinked={() => finish("Review linked")} />}
    </main>
  );
}
