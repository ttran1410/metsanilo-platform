"use client";

import { Ban, Check, CircleCheck, Clock, EyeOff, Pencil, Star } from "lucide-react";
import Link from "next/link";
import { bilingualName } from "../seasons/season-model";
import { AdminBadge, AdminButton, AdminField } from "../ui/admin-controls";
import { AdminListPreview } from "../ui/admin-list";
import { AdminNote } from "../ui/admin-messages";
import { AdminRowActionMenu, type ActionMenuItem } from "../ui/admin-row-action-menu";
import { BuyerNote, boughtText, hasVerifiedBuyer, matchedBy, type ReviewMatch } from "./review-buyer";
import { REJECTION_REASONS, sourceName, type RejectionReason, type ReviewSource } from "./review-requests";
import { dateKeyInTimezone } from "@/lib/format";
import { shopTimezone, shopToday } from "../shared/shop-location";

export type ReviewOrder = { id: string; publicReference: string; fulfillmentDate: string; productNameEn: string; volumeMl: number };
export type Review = {
  id: string;
  displayName: string;
  reviewerName?: string | null;
  isAnonymous?: boolean;
  contact: string | null;
  rating: number;
  originalText: string;
  displayText: string | null;
  source: "PUBLIC_FORM" | "MANUAL_IMPORT" | "ORDER_LINK";
  acknowledgementSource: string | null;
  verifiedBuyer: boolean;
  orderId: string | null;
  customerId?: string | null;
  status: "PENDING" | "PENDING_CONFIRMATION" | "APPROVED" | "REJECTED" | "HIDDEN" | "ARCHIVED";
  publicationAcknowledgement: boolean;
  featured: boolean;
  rejectionReason: RejectionReason | null;
  sellerReplyText: string | null;
  sellerRepliedAt: string | null;
  createdAt: string;
  /** Tells one version of the review from another. */
  updatedAt: string;
  /** The season its order counts towards. */
  season?: { id: string; nameFi: string; nameEn: string } | null;
  /** What was bought; `null` without a linked order, or for people who may not read orders. */
  order?: ReviewOrder | null;
  /** `null` without a linked customer, or for people who may not read customers. */
  customer?: { id: string; name: string } | null;
  /** The order that the typed contact finds, while nobody has decided about the buyer (#1216). */
  match?: ReviewMatch | null;
};
export type ReviewPermissions = { canModerate: boolean; canFeature: boolean; /** Linking searches orders and customers, so it needs `orders.read` and `customers.read` as well as `reviews.moderate` (#604 B8). */ canLinkIdentity?: boolean };
/** Text being written, what it was when the form opened, and the version of the review it was read from. */
export type ReviewDraft = { field: "displayText" | "sellerReplyText"; text: string; saved: string; updatedAt: string };
export const draftedText = (review: Review, field: ReviewDraft["field"]) => field === "displayText" ? review.displayText || review.originalText : review.sellerReplyText ?? "";
export type ReviewDialog = "edit" | "identity" | "link" | "approve" | "reject" | "delete";

export const reviewerName = (review: Review) => review.reviewerName || review.displayName;

export function reviewDate(value: string) {
  const timeZone = shopTimezone();
  const sameYear = dateKeyInTimezone(timeZone, value).slice(0, 4) === shopToday().slice(0, 4);
  return new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone, ...(!sameYear && { year: "numeric" }) });
}

export function ReviewStars({ rating }: { rating: number }) {
  return <span className="ui-review-stars" role="img" aria-label={`${rating} of 5 stars`}>{[1, 2, 3, 4, 5].map((star) => <Star key={star} aria-hidden="true" fill={star <= rating ? "currentColor" : "none"} />)}</span>;
}

const STATUS: Record<Review["status"], string> = { PENDING: "To decide", PENDING_CONFIRMATION: "To decide", APPROVED: "Published", REJECTED: "Rejected", HIDDEN: "Hidden", ARCHIVED: "Archived" };
export function ReviewStatus({ review }: { review: Pick<Review, "status" | "featured"> }) {
  if (review.featured) return <AdminBadge tone="good" icon={<Star aria-hidden="true" />}>Featured</AdminBadge>;
  return <AdminBadge tone={review.status === "APPROVED" ? "good" : "neutral"} icon={review.status === "APPROVED" ? <CircleCheck aria-hidden="true" /> : review.status === "REJECTED" ? <Ban aria-hidden="true" /> : STATUS[review.status] === "To decide" ? <Clock aria-hidden="true" /> : <EyeOff aria-hidden="true" />}>{STATUS[review.status]}</AdminBadge>;
}

function maskContact(contact: string) {
  if (contact.includes("@") && !contact.startsWith("@")) {
    const [name, domain] = contact.split("@");
    return `${name.slice(0, 2)}•••@${domain}`;
  }
  const compact = contact.replace(/\s/g, "");
  return compact.length > 7 ? `${compact.slice(0, 4)} ••• ${compact.slice(-4)}` : compact;
}

export function ReviewPreview({ review, sources, permissions: { canModerate, canFeature, canLinkIdentity }, busy, error, draft, onDraft, onUpdate, onSaveDraft, onDialog, onOpen, onClose }: {
  review: Review;
  sources: ReviewSource[];
  permissions: ReviewPermissions;
  busy: boolean;
  /** Why the last change was refused. */
  error: string;
  draft: ReviewDraft | null;
  onDraft: (draft: ReviewDraft | null) => void;
  onUpdate: (patch: Record<string, unknown>, done: string) => Promise<boolean>;
  onSaveDraft: (draft: ReviewDraft) => void;
  onDialog: (dialog: ReviewDialog) => void;
  /** Opens another review. */
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const write = (field: ReviewDraft["field"]) => { const text = draftedText(review, field); onDraft({ field, text, saved: text, updatedAt: review.updatedAt }); };
  // While text is being written, its Save is the one main button.
  const main = draft ? "second" : "main";
  const unsaved = draft !== null && draft.text !== draft.saved;
  const name = reviewerName(review);
  const published = review.status === "APPROVED";
  const found = review.match?.kind === "FOUND" ? review.match : null;
  const bought = review.order ?? found?.order;
  const verified = hasVerifiedBuyer(review);
  const menu: ActionMenuItem[] = canModerate ? [
    { id: "edit", label: "Edit review", onClick: () => onDialog("edit") },
    { id: "identity", label: review.isAnonymous ? "Show the name" : "Make anonymous", onClick: () => onDialog("identity") },
    ...(canLinkIdentity ? [{ id: "link", label: "Link to a buyer", onClick: () => onDialog("link") }] : []),
    // One form at a time: opening the reply would drop the text being written.
    ...(draft ? [] : [{ id: "reply", label: review.sellerReplyText ? "Edit the shop's reply" : "Reply to the reviewer", onClick: () => write("sellerReplyText") }]),
    { id: "delete", label: "Delete for good", danger: true, onClick: () => onDialog("delete") },
  ] : [];
  const feature = () => void onUpdate(review.featured ? { featured: false } : { featured: true }, review.featured ? "Review no longer featured" : "Review featured on the home page");

  return (
    <AdminListPreview id={review.id} title={name} onClose={onClose} actions={(canModerate || (published && canFeature)) && <>
      {canModerate && !published && <AdminButton kind={main} disabled={busy || unsaved || !review.publicationAcknowledgement} onClick={() => onDialog("approve")}>Publish</AdminButton>}
      {canFeature && published && <AdminButton kind={main} saving={busy} onClick={feature}>{review.featured ? "Stop featuring" : "Feature"}</AdminButton>}
      {canModerate && review.status !== "REJECTED" && <AdminButton className="ui-review-reject" disabled={busy || unsaved} onClick={() => onDialog("reject")}>Reject</AdminButton>}
    </>}>
      {error && <AdminNote kind="blocking-error" title="Not saved." text={error} />}
      <div className="ui-review-head"><div><ReviewStars rating={review.rating} /><small>{reviewDate(review.createdAt)}</small>{STATUS[review.status] !== "To decide" && <ReviewStatus review={review} />}</div>{menu.length > 0 && <AdminRowActionMenu label={`More actions for ${name}`} items={menu} />}</div>
      <p className="ui-review-text">{review.displayText || review.originalText}</p>
      {review.displayText && review.displayText !== review.originalText && <p><small>The reviewer wrote</small><br />{review.originalText}</p>}
      {canModerate && !published && !review.publicationAcknowledgement && <AdminNote kind="blocking-warning" title="Cannot be published yet." text="There is no record that the reviewer agreed to publish it." />}
      <BuyerNote review={review} canChoose={Boolean(canLinkIdentity)} busy={busy || unsaved} onConnect={(orderId) => void onUpdate({ action: "link_identity", orderId, verifiedBuyer: true }, "Order connected")} onChoose={() => onDialog("link")} onOpen={onOpen} />
      <dl>
        {bought && <div><dt>Bought</dt><dd><Link className="ui-review-order" href={`/admin/orders/${bought.id}`}>{boughtText(bought)}</Link></dd></div>}
        {found && <div><dt>Found by</dt><dd>The {matchedBy(found)}</dd></div>}
        <div><dt>Shown as</dt><dd>{review.isAnonymous ? "Anonymous" : name}</dd></div>
        {!(bought && verified) && <div><dt>Buyer</dt><dd>{!verified ? "Not matched" : review.customer ? `Verified buyer, ${review.customer.name}` : "Verified buyer"}</dd></div>}
        {review.season && <div><dt>Season</dt><dd>{bilingualName(review.season)}</dd></div>}
        {review.contact && <div><dt>Contact</dt><dd>{maskContact(review.contact)}</dd></div>}
        <div><dt>Came through</dt><dd>{review.source === "PUBLIC_FORM" ? "The shop's form" : sourceName(review.acknowledgementSource, sources)}</dd></div>
        <div><dt>Agreed to publish</dt><dd className="ui-review-consent">{review.publicationAcknowledgement ? <><Check aria-hidden="true" />Yes</> : "Not recorded"}</dd></div>
        {review.status === "REJECTED" && review.rejectionReason && <div><dt>Rejected because</dt><dd>{REJECTION_REASONS[review.rejectionReason]}</dd></div>}
      </dl>
      {found && found.choices > 1 && canLinkIdentity && <div className="ui-review-choices"><p>This {matchedBy(found)} has {found.choices} orders without a review. The newest was chosen.</p><AdminButton disabled={busy || unsaved} onClick={() => onDialog("link")}>Choose another order</AdminButton></div>}
      {review.sellerReplyText && <p><small>The shop replied{review.sellerRepliedAt && ` ${reviewDate(review.sellerRepliedAt)}`}</small><br />{review.sellerReplyText}</p>}
      {canModerate && (draft
        ? <form className="ui-review-form" onSubmit={(event) => { event.preventDefault(); if (!busy) onSaveDraft(draft); }}>
          <AdminField label={draft.field === "displayText" ? "Published text" : "The shop's reply"} hint={draft.field === "displayText" ? "The reviewer's own words stay on record." : "Everybody can read it under the review."}>{(control) => <textarea {...control} autoFocus rows={4} maxLength={2000} readOnly={busy} value={draft.text} onChange={(event) => onDraft({ ...draft, text: event.target.value })} />}</AdminField>
          <div><AdminButton kind="quiet" onClick={() => onDraft(null)} disabled={busy}>Cancel</AdminButton><AdminButton type="submit" kind="main" saving={busy}>Save</AdminButton></div>
        </form>
        : <AdminButton icon={<Pencil aria-hidden="true" />} onClick={() => write("displayText")}>Edit the published text</AdminButton>)}
      {unsaved && <AdminNote kind="blocking-warning" title={`${published ? "Reject is" : review.status === "REJECTED" ? "Publish is" : "Publish and Reject are"} off.`} text="Save or cancel your text first." />}
    </AdminListPreview>
  );
}
