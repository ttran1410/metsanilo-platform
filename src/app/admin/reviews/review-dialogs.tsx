"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { isCustomerLinkEligible } from "@/domain/customer-link-eligibility";
import { formatPhone } from "@/domain/phone-number";
import { foundByName } from "../customers/customer-presentation";
import type { CustomerRow } from "../customers/types/customer-row";
import { orderDay, orderLitres } from "../orders/list/order-presentation";
import { adminRequest } from "../shared/admin-response";
import { AdminButton, AdminField, AdminRadioCards, AdminSelect } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { AdminDialog } from "../ui/primitives";
import { reviewerName, type Review, type ReviewOrder } from "./review-preview";
import { REJECTION_REASONS, loadReview, readCopy, sendReview, sourceName, type RejectionReason, type ReviewSource } from "./review-requests";

/** Shows exactly what visitors will see. */
export function PublishDialog({ review, hidden, busy, onClose, onPublish }: { review: Review; /** Reviews are turned off in the shop. */ hidden: boolean; busy: boolean; onClose: () => void; onPublish: () => void }) {
  return <AdminDialog title="Publish this review?" busy={busy} cancelLabel="Not yet" onClose={onClose} onSubmit={onPublish} actions={<AdminButton type="submit" kind="main" data-first-focus saving={busy}>Publish</AdminButton>}>
    <blockquote className="ui-review-quote"><p>{review.displayText || review.originalText}</p><footer>{review.isAnonymous ? "Anonymous customer" : reviewerName(review)}, {review.verifiedBuyer ? "verified buyer" : "public review"}, {review.rating} of 5 stars</footer></blockquote>
    {hidden && <p>Reviews are hidden in the shop now. It shows when they are turned on again.</p>}
  </AdminDialog>;
}

export function RejectDialog({ busy, onClose, onReject }: { busy: boolean; onClose: () => void; onReject: (reason: RejectionReason) => void }) {
  const [reason, setReason] = useState<RejectionReason | null>(null);
  const [tried, setTried] = useState(false);
  return <AdminDialog title="Reject this review?" description="Visitors never see it. You can publish it later." busy={busy} cancelLabel="Go back" onClose={onClose} onSubmit={() => { if (reason) onReject(reason); else setTried(true); }} actions={<AdminButton type="submit" kind="main" saving={busy}>Reject review</AdminButton>}>
    <AdminRadioCards label="Reason" value={reason} options={Object.entries(REJECTION_REASONS).map(([value, label]) => ({ value: value as RejectionReason, label }))} error={tried && !reason ? "Choose a reason." : undefined} onChange={setReason} />
  </AdminDialog>;
}

type Errors = Record<string, string | false | undefined>;

/** What was not changed in the form follows the other person's change. */
const takeLatest = <Draft extends object>(typed: Draft, before: Draft, now: Draft) => Object.fromEntries(Object.entries(typed).map(([field, value]) => [field, value === before[field as keyof Draft] ? now[field as keyof Draft] : value])) as Draft;

/** A form about one review. A refused save keeps what was typed. After a conflict the next save is made on the latest version. */
function ReviewForm({ title, description, submitLabel, wrong, send, base, onLatest, onRefused, onClose, onSaved, children }: { title: string; description?: string; submitLabel: string; wrong: Errors; send: () => ReturnType<typeof sendReview>; /** The review as the form read it; a new review has none. */ base?: Review; onLatest?: (latest: Review) => void; onRefused?: () => void; onClose: () => void; onSaved: (review: Review) => void; /** The errors are empty until the first try. */ children: (errors: Record<string, string | undefined>) => ReactNode }) {
  const fields = useRef<HTMLDivElement>(null);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  async function submit() {
    setTried(true);
    setFailure("");
    if (Object.values(wrong).some(Boolean)) {
      setTimeout(() => fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setSaving(true);
    const answer = await send();
    if (answer.data) return onSaved(answer.data);
    const latest = answer.conflict && base ? await loadReview(base.id) : null;
    if (latest) onLatest?.(latest);
    onRefused?.();
    setFailure(latest ? `${answer.failure} The latest version is loaded, and what you wrote is kept. Check it and save again.` : answer.failure);
    setSaving(false);
  }
  return <AdminDialog title={title} description={description} busy={saving} onClose={onClose} onSubmit={() => void submit()} actions={<AdminButton type="submit" kind="main" saving={saving}>{submitLabel}</AdminButton>}>
    {failure && <AdminNote kind="blocking-error" title="Not saved." text={failure} />}
    <div ref={fields} className="ui-review-fields">{children(tried ? Object.fromEntries(Object.entries(wrong).map(([name, error]) => [name, error || undefined])) : {})}</div>
  </AdminDialog>;
}

const Check = ({ checked, onChange, children }: { checked: boolean; onChange: (checked: boolean) => void; children: ReactNode }) =>
  <label className="ui-review-check"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /><span>{children}</span></label>;

function RatingField({ value, onChange }: { value: number; onChange: (rating: number) => void }) {
  return <AdminField label="Rating">{(control) => <AdminSelect {...control} value={value} onChange={(event) => onChange(Number(event.target.value))}>{[5, 4, 3, 2, 1].map((stars) => <option key={stars} value={stars}>{stars === 1 ? "1 star" : `${stars} stars`}</option>)}</AdminSelect>}</AdminField>;
}

/** The review's own source stays a choice when the shop no longer has it. */
function SourceField({ label, value, sources, onChange }: { label: string; value: string; sources: ReviewSource[]; onChange: (source: string) => void }) {
  return <AdminField label={label}>{(control) => <AdminSelect {...control} value={value} onChange={(event) => onChange(event.target.value)}>{[...sources.map(({ key }) => key), ...(sources.some(({ key }) => key === value) ? [] : [value])].map((key) => <option key={key} value={key}>{sourceName(key, sources)}</option>)}</AdminSelect>}</AdminField>;
}

const NOTE_HINT = "How the reviewer agreed. Only staff see it.";
const NOTE_WRONG = "Write how the reviewer agreed.";
const NAME_WRONG = "Write a name of at least 2 letters.";
const ORDER_WRONG = "A verified buyer needs an order. Write its number, or the phone or email it was made with.";

function NoteField({ value, error, onChange }: { value: string; error?: string; onChange: (note: string) => void }) {
  return <AdminField label="Note about the agreement" hint={NOTE_HINT} error={error}>{(control) => <textarea {...control} rows={2} maxLength={500} value={value} onChange={(event) => onChange(event.target.value)} />}</AdminField>;
}

function OrderField({ value, error, optional, onChange }: { value: string; error?: string; optional: boolean; onChange: (order: string) => void }) {
  return <AdminField label="Order number, phone or email" optional={optional} error={error}>{(control) => <input {...control} autoComplete="off" value={value} onChange={(event) => onChange(event.target.value)} />}</AdminField>;
}

/** A review that came by message, by phone or on paper. */
export function AddReviewDialog({ sources, onClose, onSaved }: { sources: ReviewSource[]; onClose: () => void; onSaved: (review: Review) => void }) {
  const [draft, setDraft] = useState({ name: "", anonymous: false, rating: 5, source: sources[0]?.key ?? "WHATSAPP", order: "", note: "", text: "", verified: true });
  const set = (change: Partial<typeof draft>) => setDraft((current) => ({ ...current, ...change }));
  return <ReviewForm title="Add a review" description="It waits under To decide until somebody publishes it." submitLabel="Add review" onClose={onClose} onSaved={onSaved}
    wrong={{ name: draft.name.trim().length < 2 && NAME_WRONG, text: draft.text.trim().length < 10 && "Write at least 10 letters.", order: draft.verified && !draft.order.trim() && ORDER_WRONG, note: draft.note.trim().length < 2 && NOTE_WRONG }}
    send={() => sendReview("POST", { displayName: draft.name.trim(), reviewerName: draft.name.trim(), isAnonymous: draft.anonymous, rating: draft.rating, originalText: draft.text.trim(), orderId: draft.order.trim() || undefined, verifiedBuyer: draft.verified, acknowledgementSource: draft.source, publicationConsentNote: draft.note.trim() })}>
    {(errors) => <>
      <AdminField label="Reviewer" error={errors.name}>{(control) => <input {...control} autoComplete="off" maxLength={80} value={draft.name} onChange={(event) => set({ name: event.target.value })} />}</AdminField>
      <RatingField value={draft.rating} onChange={(rating) => set({ rating })} />
      <Check checked={draft.anonymous} onChange={(anonymous) => set({ anonymous })}>Show as anonymous. Only staff see the name.</Check>
      <AdminField label="What the reviewer wrote" hint="It cannot be changed later. The published text can." error={errors.text}>{(control) => <textarea {...control} rows={4} maxLength={2000} value={draft.text} onChange={(event) => set({ text: event.target.value })} />}</AdminField>
      <OrderField value={draft.order} error={errors.order} optional={!draft.verified} onChange={(order) => set({ order })} />
      <SourceField label="Came through" value={draft.source} sources={sources} onChange={(source) => set({ source })} />
      <Check checked={draft.verified} onChange={(verified) => set({ verified })}>Verified buyer</Check>
      <NoteField value={draft.note} error={errors.note} onChange={(note) => set({ note })} />
    </>}
  </ReviewForm>;
}

/** Empty when staff added the review without one. */
const knownSource = (review: Review) => review.acknowledgementSource || (review.source === "PUBLIC_FORM" ? "PUBLIC_FORM" : "");

const savedNameOf = (review: Review) => review.reviewerName || (review.isAnonymous ? "" : review.displayName);
const editDraft = (review: Review) => ({ name: savedNameOf(review), anonymous: review.isAnonymous ?? false, rating: review.rating, source: knownSource(review), order: review.order?.publicReference ?? review.orderId ?? "", verified: review.verifiedBuyer, note: "" });

/** Everything but the text, which the preview edits. */
export function EditReviewDialog({ review: opened, sources, onRefused, onClose, onSaved }: { review: Review; sources: ReviewSource[]; onRefused?: () => void; onClose: () => void; onSaved: () => void }) {
  const [review, setReview] = useState(opened);
  const savedName = savedNameOf(review);
  const [draft, setDraft] = useState(() => editDraft(review));
  const set = (change: Partial<typeof draft>) => setDraft((current) => ({ ...current, ...change }));
  const name = draft.name.trim();
  const order = draft.order.trim();
  const identityChanged = draft.anonymous !== (review.isAnonymous ?? false) || name !== savedName;
  // Mirrors the server rule (reviewVerification): a verified buyer without an order needs a linked customer, except
  // a review already verified without any order, which keeps its basis through unrelated edits.
  const needsOrder = draft.verified && !order && !review.customerId && !(review.verifiedBuyer && !review.orderId);
  return <ReviewForm title="Edit review" submitLabel="Save" base={review} onLatest={(latest) => { setDraft((typed) => takeLatest(typed, editDraft(review), editDraft(latest))); setReview(latest); }} onRefused={onRefused} onClose={onClose} onSaved={onSaved}
    wrong={{ name: !draft.anonymous && name.length < 2 && NAME_WRONG, order: needsOrder && ORDER_WRONG, note: identityChanged && draft.note.trim().length < 2 && NOTE_WRONG }}
    send={() => sendReview("PUT", {
      ...readCopy(review), rating: draft.rating, ...(draft.source && { acknowledgementSource: draft.source }), orderId: order, verifiedBuyer: draft.verified, ...(name && { displayName: name }),
      ...(identityChanged && { action: "publication_identity", isAnonymous: draft.anonymous, reviewerName: name || undefined, consentSource: draft.source || "OTHER", consentNote: draft.note.trim() }),
    })}>
    {(errors) => <>
      <AdminField label="Reviewer" optional={draft.anonymous} error={errors.name}>{(control) => <input {...control} autoComplete="off" maxLength={80} value={draft.name} onChange={(event) => set({ name: event.target.value })} />}</AdminField>
      <RatingField value={draft.rating} onChange={(rating) => set({ rating })} />
      <Check checked={draft.anonymous} onChange={(anonymous) => set({ anonymous })}>Show as anonymous. Only staff see the name.</Check>
      {identityChanged && <>
        {!draft.anonymous && <AdminNote kind="blocking-warning" title="The review goes back to To decide." text="It leaves the shop until somebody publishes it with the new name." />}
        <NoteField value={draft.note} error={errors.note} onChange={(note) => set({ note })} />
      </>}
      <OrderField value={draft.order} error={errors.order} optional={!needsOrder} onChange={(next) => set({ order: next })} />
      <SourceField label="Came through" value={draft.source} sources={sources} onChange={(source) => set({ source })} />
      <Check checked={draft.verified} onChange={(verified) => set({ verified })}>Verified buyer</Check>
    </>}
  </ReviewForm>;
}

export function PublicNameDialog({ review: opened, sources, onRefused, onClose, onSaved }: { review: Review; sources: ReviewSource[]; onRefused?: () => void; onClose: () => void; onSaved: (review: Review) => void }) {
  const [review, setReview] = useState(opened);
  // What the person came to do. It stays the same when a colleague did it meanwhile.
  const hide = !opened.isAnonymous;
  const nameOf = (from: Review) => from.reviewerName || (hide ? from.displayName : "");
  const [name, setName] = useState(nameOf(review));
  const [source, setSource] = useState(knownSource(review) || sources[0]?.key || "OTHER");
  const [note, setNote] = useState("");
  return <ReviewForm title={hide ? "Make this review anonymous?" : "Show the reviewer's name?"} submitLabel={hide ? "Make anonymous" : "Show the name"} base={review} onLatest={(latest) => { if (name === nameOf(review)) setName(nameOf(latest)); setReview(latest); }} onRefused={onRefused} onClose={onClose} onSaved={onSaved}
    description={hide ? "The name leaves the shop at once. Staff still see it." : "The review leaves the shop and goes back to To decide."}
    wrong={{ name: !hide && name.trim().length < 2 && NAME_WRONG, note: note.trim().length < 2 && (hide ? "Write why." : NOTE_WRONG) }}
    send={() => sendReview("PATCH", { ...readCopy(review), action: "publication_identity", isAnonymous: hide, reviewerName: name.trim() || undefined, consentSource: source, consentNote: note.trim() })}>
    {(errors) => <>
      {!hide && <AdminField label="Name in the shop" error={errors.name}>{(control) => <input {...control} autoComplete="off" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />}</AdminField>}
      <SourceField label={hide ? "Asked through" : "Agreed through"} value={source} sources={sources} onChange={setSource} />
      {hide
        ? <AdminField label="Why" hint="Only staff see it." error={errors.note}>{(control) => <textarea {...control} rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />}</AdminField>
        : <NoteField value={note} error={errors.note} onChange={setNote} />}
    </>}
  </ReviewForm>;
}

const FOUND = 5;
type FoundOrder = ReviewOrder & { customerName: string; mobile: string | null; email: string | null };
/** `null` when that search failed. */
type Found = { term: string; orders: FoundOrder[] | null; customers: CustomerRow[] | null };

/** Orders and customers are searched on the server, a few at a time (#808). */
export function LinkBuyerDialog({ review: opened, onRefused, onClose, onLinked }: { review: Review; onRefused?: () => void; onClose: () => void; onLinked: () => void }) {
  const [review, setReview] = useState(opened);
  const [typed, setTyped] = useState(review.contact || review.reviewerName || (review.isAnonymous ? "" : review.displayName));
  const [found, setFound] = useState<Found | null>(null);
  const [tries, setTries] = useState(0);
  const [saving, setSaving] = useState("");
  const [failure, setFailure] = useState("");
  const term = typed.trim();
  const asks = term.length >= 2;
  useEffect(() => {
    if (!asks) return;
    const request = new AbortController();
    const search = <Item,>(path: string, query: Record<string, string>) => adminRequest<{ items: Item[] }>(`${path}?${new URLSearchParams({ q: term, ...query })}`, { signal: request.signal }).then(({ items }) => items, () => null);
    const timer = window.setTimeout(() => {
      void Promise.all([search<FoundOrder>("/api/admin/orders", { page: "1", pageSize: String(FOUND) }), search<CustomerRow>("/api/admin/customers", { limit: String(FOUND) })])
        .then(([orders, customers]) => { if (!request.signal.aborted) setFound({ term, orders, customers: customers && customers.filter(isCustomerLinkEligible) }); });
    }, 300);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [asks, term, tries]);
  const answer = asks && found?.term === term ? found : null;

  async function link(id: string, target: { orderId: string } | { customerId: string }) {
    setSaving(id);
    setFailure("");
    const answer = await sendReview("PATCH", { ...readCopy(review), action: "link_identity", ...target, verifiedBuyer: true });
    if (answer.data) return onLinked();
    const latest = answer.conflict ? await loadReview(review.id) : null;
    if (latest) setReview(latest);
    onRefused?.();
    setFailure(latest ? `${answer.failure} ${latest.order ? `It is linked to order ${latest.order.publicReference} now.` : latest.orderId || latest.customerId ? "It is linked to a buyer now." : "It is not linked now."} Link again if it is still right.` : answer.failure);
    setSaving("");
  }
  const group = <Item extends { id: string }>(title: string, one: string, items: Item[] | null, row: (item: Item) => { name: string; facts: Array<string | null | undefined>; target: Parameters<typeof link>[1] }) => (
    <section aria-label={title}>
      <h3>{title}</h3>
      {items === null ? <AdminNote kind="blocking-error" text={`${title} could not be searched.`} action={<AdminButton size="small" onClick={() => { setFound(null); setTries(tries + 1); }}>Try again</AdminButton>} />
        : items.length === 0 ? <p>No {one} matches.</p>
        : <ul>{items.map((item) => { const { name, facts, target } = row(item); return <li key={item.id}><span><strong>{name}</strong><small>{facts.filter(Boolean).join(", ")}</small></span><AdminButton size="small" aria-label={`Link ${name}`} saving={saving === item.id} disabled={saving !== "" && saving !== item.id} onClick={() => void link(item.id, target)}>Link</AdminButton></li>; })}</ul>}
      {items && items.length === FOUND && <p>Only the first {FOUND} show. Write more to narrow the search.</p>}
    </section>
  );
  return <AdminDialog title="Link to a buyer" description="The review then shows as from a verified buyer." busy={saving !== ""} onClose={onClose} onSubmit={() => undefined}>
    {failure && <AdminNote kind="blocking-error" title="Not linked." text={failure} />}
    <label className="ui-list-search ui-review-search"><span><Search aria-hidden="true" /></span><input type="search" aria-label="Order number, name, phone or email" placeholder="Order number, name, phone or email" maxLength={160} value={typed} onChange={(event) => setTyped(event.target.value)} /></label>
    <div className="ui-review-found" aria-busy={(asks && !answer) || undefined}>
      <p role="status">{!asks ? "Write at least 2 letters." : answer ? "" : "Searching…"}</p>
      {answer && <>
        {group("Orders", "order", answer.orders, (order) => ({ name: order.publicReference, facts: [order.customerName, `${order.productNameEn} ${orderLitres(order.volumeMl)}`, orderDay(order.fulfillmentDate, { names: false })], target: { orderId: order.id } }))}
        {group("Customers", "customer", answer.customers, (customer) => ({ name: customer.name, facts: [customer.mobile ? formatPhone(customer.mobile) : customer.email ?? customer.facebookProfile, customer.city, foundByName(term, customer)], target: { customerId: customer.id } }))}
      </>}
    </div>
  </AdminDialog>;
}
