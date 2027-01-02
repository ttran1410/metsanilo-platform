"use client";

import { useRef, useState, type ReactNode } from "react";
import { Copy } from "lucide-react";
import { publishQuestion } from "@/domain/order-message";
import type { Locale } from "@/lib/format";
import { shortName } from "@/lib/short-name";
import { AdminButton, AdminField, AdminRadioCards, AdminSelect } from "../ui/admin-controls";
import { AdminNote, showAdminToast, useAdminCopy } from "../ui/admin-messages";
import { AdminDialog } from "../ui/primitives";
import { BuyerField, BuyerPicker, boughtText, buyerFields, matchedBy, type Buyer } from "./review-buyer";
import { ReviewStars, reviewerName, type Review } from "./review-preview";
import { REJECTION_REASONS, loadReview, readCopy, sendReview, sourceName, type RejectionReason, type ReviewSource } from "./review-requests";

/** Shows exactly what visitors will see. `onPublish` tells if the review becomes a verified buyer's. */
export function PublishDialog({ review, hidden, busy, onClose, onPublish }: { review: Review; /** Reviews are turned off in the shop. */ hidden: boolean; busy: boolean; onClose: () => void; onPublish: (verified: boolean) => void }) {
  const match = review.match?.kind === "FOUND" ? review.match : null;
  // A typed number does not prove who writes, so staff can publish without the words.
  const [verified, setVerified] = useState(true);
  const isVerified = match ? verified : review.verifiedBuyer;
  return <AdminDialog title="Publish this review?" busy={busy} cancelLabel="Not yet" onClose={onClose} onSubmit={() => onPublish(isVerified)} actions={<AdminButton type="submit" kind="main" data-first-focus saving={busy}>Publish</AdminButton>}>
    <blockquote className="ui-review-quote"><p>{review.originalText}</p><footer>{review.isAnonymous ? "Anonymous customer" : reviewerName(review)}, {isVerified ? "verified buyer" : "public review"}, {review.rating} of 5 stars</footer></blockquote>
    {match && <Check checked={verified} onChange={setVerified}>Show as a verified buyer<small>{match.order ? `${match.order.customerName} bought ${boughtText(match.order)}.` : `An order was found by the ${matchedBy(match)}.`} Take the tick away if somebody else wrote the review.</small></Check>}
    {review.match?.kind === "OLDER" && <AdminNote kind="blocking-warning" title="An older order was found." text="Connect it first, if this buyer should show as verified." />}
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
function ReviewForm({ title, description, intro, submitLabel, wrong, send, base, onLatest, onRefused, onClose, onSaved, children }: { title: string; description?: string; /** Above the fields. */ intro?: ReactNode; submitLabel: string; wrong: Errors; send: () => ReturnType<typeof sendReview>; /** The review as the form read it; a new review has none. */ base?: Review; onLatest?: (latest: Review) => void; onRefused?: () => void; onClose: () => void; onSaved: (review: Review) => void; /** The errors are empty until the first try. */ children: (errors: Record<string, string | undefined>) => ReactNode }) {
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
    {intro}
    <div ref={fields} className="ui-review-fields">{children(tried ? Object.fromEntries(Object.entries(wrong).map(([name, error]) => [name, error || undefined])) : {})}</div>
  </AdminDialog>;
}

const Check = ({ checked, onChange, children }: { checked: boolean; onChange: (checked: boolean) => void; children: ReactNode }) =>
  <label className="ui-review-check"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /><span>{children}</span></label>;

/** `0` until somebody chooses: five stars that nobody gave are easy to save by accident. */
function RatingField({ value, error, onChange }: { value: number; error?: string; onChange: (rating: number) => void }) {
  return <AdminField label="Rating" error={error}>{(control) => <AdminSelect {...control} value={value} onChange={(event) => onChange(Number(event.target.value))}>{value === 0 && <option value={0}>What did they say?</option>}{[5, 4, 3, 2, 1].map((stars) => <option key={stars} value={stars}>{stars === 1 ? "1 star" : `${stars} stars`}</option>)}</AdminSelect>}</AdminField>;
}

/** The review's own source stays a choice when the shop no longer has it. */
function SourceField({ label, value, sources, onChange }: { label: string; value: string; sources: ReviewSource[]; onChange: (source: string) => void }) {
  return <AdminField label={label}>{(control) => <AdminSelect {...control} value={value} onChange={(event) => onChange(event.target.value)}>{[...sources.map(({ key }) => key), ...(sources.some(({ key }) => key === value) ? [] : [value])].map((key) => <option key={key} value={key}>{sourceName(key, sources)}</option>)}</AdminSelect>}</AdminField>;
}

const NOTE_HINT = "How the reviewer agreed. Only staff see it.";
const NOTE_WRONG = "Write how the reviewer agreed.";
const NO_BUYER = "Without a choice the review has no “Verified buyer”.";
const NAME_WRONG = "Write a name of at least 2 letters.";

function NoteField({ value, error, onChange }: { value: string; error?: string; onChange: (note: string) => void }) {
  return <AdminField label="Note about the agreement" hint={NOTE_HINT} error={error}>{(control) => <textarea {...control} rows={2} maxLength={500} value={value} onChange={(event) => onChange(event.target.value)} />}</AdminField>;
}

/** Asks first, because what a customer writes to the shop is not yet for everybody. */
function AgreedBox({ question }: { question: string }) {
  const { copy, note: notCopied } = useAdminCopy();
  return <div className="ui-review-agreed">
    <p><strong>Did they agree to publish it?</strong> If not yet, ask: “{question}”</p>
    <AdminButton size="small" icon={<Copy aria-hidden="true" />} onClick={() => copy(question, "The question was not copied. Try again.", () => showAdminToast("Question copied"))}>Copy the question</AdminButton>
    {notCopied}
    <p>If it is only for the shop, close this and write it in Notes on the order.</p>
  </div>;
}

/** A review that came by message, by phone or on paper. With `answer` it is what the customer of one order answered (#1219). */
export function AddReviewDialog({ sources, canChooseBuyer = false, answer, onClose, onSaved }: { sources: ReviewSource[]; /** Orders and customers are only for people who may read them. */ canChooseBuyer?: boolean; answer?: { order: NonNullable<Buyer["order"]> & { customerName: string }; language: Locale }; onClose: () => void; onSaved: (review: Review) => void }) {
  const [draft, setDraft] = useState(() => ({
    name: answer ? shortName(answer.order.customerName) : "", anonymous: false, rating: 0, source: answer && sources.some(({ key }) => key === "WHATSAPP") ? "WHATSAPP" : sources[0]?.key ?? "WHATSAPP",
    buyer: (answer ? { order: answer.order } : null) as Buyer | null, note: "", text: "",
  }));
  const set = (change: Partial<typeof draft>) => setDraft((current) => ({ ...current, ...change }));
  const nameOf = (buyer: Buyer | null) => shortName((buyer?.order ? buyer.order.customerName : buyer?.customer.name) ?? "");
  // The shop shows the name, so it starts short. A name that somebody wrote stays.
  const choose = (buyer: Buyer | null) => setDraft((current) => ({ ...current, buyer, ...((!current.name.trim() || current.name === nameOf(current.buyer)) && { name: nameOf(buyer) }) }));
  return <ReviewForm title={answer ? "Add their answer" : "Add a review"} description={answer ? "For a customer who answered by message or phone. It waits under To decide." : "It waits under To decide until somebody publishes it."} intro={answer && <AgreedBox question={publishQuestion(answer.language, shortName(answer.order.customerName))} />} submitLabel="Add review" onClose={onClose} onSaved={onSaved}
    wrong={{ name: draft.name.trim().length < 2 && NAME_WRONG, rating: draft.rating === 0 && "Choose the stars.", text: draft.text.trim().length < 10 && "Write at least 10 letters.", note: draft.note.trim().length < 2 && NOTE_WRONG }}
    send={() => sendReview("POST", { displayName: draft.name.trim(), reviewerName: draft.name.trim(), isAnonymous: draft.anonymous, rating: draft.rating, originalText: draft.text.trim(), ...(draft.buyer && buyerFields(draft.buyer)), acknowledgementSource: draft.source, publicationConsentNote: draft.note.trim() })}>
    {(errors) => <>
      {answer ? <BuyerField buyer={draft.buyer} /> : canChooseBuyer ? <BuyerField buyer={draft.buyer} hint={NO_BUYER} onChange={choose} /> : <AdminNote kind="information" id="review-buyer-permission" text="Somebody who may see orders and customers can choose later who bought the berries." />}
      <AdminField label="Reviewer" error={errors.name}>{(control) => <input {...control} autoComplete="off" maxLength={80} value={draft.name} onChange={(event) => set({ name: event.target.value })} />}</AdminField>
      <RatingField value={draft.rating} error={errors.rating} onChange={(rating) => set({ rating })} />
      <Check checked={draft.anonymous} onChange={(anonymous) => set({ anonymous })}>Show as anonymous. Only staff see the name.</Check>
      <AdminField label={answer ? "What the customer wrote" : "What the reviewer wrote"} hint="The stars and the words cannot be changed later." error={errors.text}>{(control) => <textarea {...control} rows={4} maxLength={2000} value={draft.text} onChange={(event) => set({ text: event.target.value })} />}</AdminField>
      <SourceField label="Came through" value={draft.source} sources={sources} onChange={(source) => set({ source })} />
      <NoteField value={draft.note} error={errors.note} onChange={(note) => set({ note })} />
    </>}
  </ReviewForm>;
}

/** Empty when staff added the review without one. */
const knownSource = (review: Review) => review.acknowledgementSource || (review.source === "PUBLIC_FORM" ? "PUBLIC_FORM" : "");

const savedNameOf = (review: Review) => review.reviewerName || (review.isAnonymous ? "" : review.displayName);
const editDraft = (review: Review) => ({ name: savedNameOf(review), anonymous: review.isAnonymous ?? false, source: knownSource(review), /** Not there until somebody changes it. */ buyer: undefined as Buyer | null | undefined, note: "" });
/** The one that the review has now, or that is found for it. */
function buyerOf(review: Review): Buyer | "LEGACY" | null {
  const order = review.order ?? (review.match?.kind === "FOUND" ? review.match.order : null);
  if (order) return { order: { customerName: review.customer?.name, ...order } };
  if (!review.verifiedBuyer) return null;
  return review.customer ? { customer: review.customer } : "LEGACY";
}

/** Everything but the stars and the words: they are the customer's own (#1506). */
export function EditReviewDialog({ review: opened, sources, canChooseBuyer = false, onRefused, onClose, onSaved }: { review: Review; sources: ReviewSource[]; canChooseBuyer?: boolean; onRefused?: () => void; onClose: () => void; onSaved: () => void }) {
  const [review, setReview] = useState(opened);
  const savedName = savedNameOf(review);
  const [draft, setDraft] = useState(() => editDraft(review));
  const set = (change: Partial<typeof draft>) => setDraft((current) => ({ ...current, ...change }));
  const name = draft.name.trim();
  const foundBy = review.match?.kind === "FOUND" ? matchedBy(review.match) : undefined;
  const identityChanged = draft.anonymous !== (review.isAnonymous ?? false) || name !== savedName;
  return <ReviewForm title="Edit review" submitLabel="Save" base={review} onLatest={(latest) => { setDraft((typed) => takeLatest(typed, editDraft(review), editDraft(latest))); setReview(latest); }} onRefused={onRefused} onClose={onClose} onSaved={onSaved}
    intro={<><blockquote className="ui-review-quote"><ReviewStars rating={review.rating} /><p>{review.originalText}</p></blockquote><p>Nobody can change the stars or the words. If staff made a mistake while adding the review, delete it and add it again.</p></>}
    wrong={{ name: !draft.anonymous && name.length < 2 && NAME_WRONG, note: identityChanged && draft.note.trim().length < 2 && NOTE_WRONG }}
    send={() => sendReview("PUT", {
      ...readCopy(review), ...(draft.source && { acknowledgementSource: draft.source }), ...(name && { displayName: name }),
      // Nothing is saved yet for an order that was only found, so there is nothing to take away.
      ...(draft.buyer ? { ...buyerFields(draft.buyer), verifiedBuyer: true } : draft.buyer === null && !foundBy && { orderId: "", verifiedBuyer: false }),
      ...(identityChanged && { action: "publication_identity", isAnonymous: draft.anonymous, reviewerName: name || undefined, consentSource: draft.source || "OTHER", consentNote: draft.note.trim() }),
    })}>
    {(errors) => <>
      <AdminField label="Reviewer" optional={draft.anonymous} error={errors.name}>{(control) => <input {...control} autoComplete="off" maxLength={80} value={draft.name} onChange={(event) => set({ name: event.target.value })} />}</AdminField>
      <Check checked={draft.anonymous} onChange={(anonymous) => set({ anonymous })}>Show as anonymous. Only staff see the name.</Check>
      {identityChanged && <>
        {!draft.anonymous && <AdminNote kind="blocking-warning" title="The review goes back to To decide." text="It leaves the shop until somebody publishes it with the new name." />}
        <NoteField value={draft.note} error={errors.note} onChange={(note) => set({ note })} />
      </>}
      <SourceField label="Came through" value={draft.source} sources={sources} onChange={(source) => set({ source })} />
      {canChooseBuyer && <BuyerField buyer={draft.buyer === undefined ? buyerOf(review) : draft.buyer} foundBy={draft.buyer === undefined ? foundBy : undefined} hint={foundBy ? `Without a choice, the order found by the ${foundBy} stays.` : NO_BUYER} onChange={(buyer) => set({ buyer })} />}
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

export function LinkBuyerDialog({ review: opened, onRefused, onClose, onLinked }: { review: Review; onRefused?: () => void; onClose: () => void; onLinked: () => void }) {
  const [review, setReview] = useState(opened);
  const [saving, setSaving] = useState("");
  const [failure, setFailure] = useState("");
  const [refusals, setRefusals] = useState(0);
  async function link(buyer: Buyer) {
    setSaving(buyer.order?.id ?? buyer.customer!.id);
    setFailure("");
    const answer = await sendReview("PATCH", { ...readCopy(review), action: "link_identity", ...buyerFields(buyer), verifiedBuyer: true });
    if (answer.data) return onLinked();
    const latest = answer.conflict ? await loadReview(review.id) : null;
    if (latest) setReview(latest);
    onRefused?.();
    // Another review can have the order now, so the list is searched again.
    setRefusals((count) => count + 1);
    setFailure(latest ? `${answer.failure} ${latest.order ? `It is linked to order ${latest.order.publicReference} now.` : latest.orderId || latest.verifiedBuyer ? "It is linked to a buyer now." : "It is not linked now."} Choose again if it is still right.` : answer.failure);
    setSaving("");
  }
  return <AdminDialog title="Link to a buyer" description="The review then shows as from a verified buyer." busy={saving !== ""} onClose={onClose} onSubmit={() => undefined}>
    {failure && <AdminNote kind="blocking-error" title="Not linked." text={failure} />}
    <BuyerPicker start={review.contact || review.reviewerName || (review.isAnonymous ? "" : review.displayName)} saving={saving} refresh={refusals} onChoose={(buyer) => void link(buyer)} />
  </AdminDialog>;
}
