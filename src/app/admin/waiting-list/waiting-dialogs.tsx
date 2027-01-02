"use client";

import { useEffect, useState } from "react";
import { Copy, Phone } from "lucide-react";
import { MESSAGE_MAX_LENGTH } from "@/domain/inbox/inbox-values";
import type { PlaceConversation } from "@/domain/inbox/views";
import { waitingMessage } from "@/domain/order-message";
import { formatPhone, isLandline, type PhoneProblem } from "@/domain/phone-number";
import { PhoneField } from "../../phone-field";
import { phoneProblemText } from "../../phone-text";
import { conversationHref } from "../inbox/url-state";
import { orderDay, orderLitres } from "../orders/list/order-presentation";
import type { FormProduct } from "../orders/form/order-form-model";
import "../orders/detail/contact-customer.css";
import { messageLink } from "../shared/message-link";
import { shopCountry, shopPhone, shopToday } from "../shared/shop-location";
import { AdminButton, AdminButtonLink, AdminField, AdminSelect } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { AdminDialog } from "../ui/primitives";
import { addPlace, askInChat, deletePlace, loadOtherDays, placeFailure, type AskedVia, type NewPlace, type Place, type PlaceFailure } from "./waiting-list-requests";
import { firstName, STAFF_SOURCES, wantedDay } from "./waiting-presentation";

/** The most days one message names. */
const DAYS_IN_MESSAGE = 3;

const CLOSED: Record<NonNullable<PlaceConversation["closed"]>, (name: string) => string> = {
  OFF: (name) => `Customers cannot write in the chat now, so ${name} could not answer there.`,
  NOT_OPEN: (name) => `The chat no longer opens on ${name}’s device, so an answer there would not be read.`,
  BLOCKED: (name) => `${name} is blocked in the inbox, so you cannot ask there.`,
};

/**
 * Write, or Offer another day: a ready message in the person's language, opened in staff's own phone. Pressing Text
 * message or WhatsApp also saves that they were asked (#1197); the link opens whatever the save does. Somebody with a
 * linked chat is asked there instead, and the message is saved with "asked" or not at all (#1207). A landline is called,
 * and staff say afterwards that they asked (#1211).
 */
export function WriteDialog({ place, otherDay, chat, inInbox = false, onSent, onAsked, onFailed, onClose }: {
  /** As it was when the dialog opened, so a colleague's change stops the question. */ place: Place; otherDay: boolean;
  /** The linked chat as it is now, for somebody who may answer there. */ chat?: PlaceConversation | null;
  /** The conversation stands beside the dialog, so a question that waits has been read. */ inInbox?: boolean;
  onSent: (via: AskedVia) => void; onAsked: () => void; /** Loads again what the dialog did not know. */ onFailed: () => void; onClose: () => void;
}) {
  const name = firstName(place.name);
  const [days, setDays] = useState<string[] | null>(otherDay ? null : []);
  const [failure, setFailure] = useState<PlaceFailure | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [copied, setCopied] = useState("");
  useEffect(() => {
    if (!otherDay) return;
    let current = true;
    loadOtherDays(place.id).then(({ days: found }) => { if (current) setDays(found.slice(0, DAYS_IN_MESSAGE).map(({ date }) => date)); }, (error) => { if (current) setFailure(placeFailure(error, "The free days did not load.")); });
    return () => { current = false; };
  }, [otherDay, place.id]);
  const ready = days !== null && (!otherDay || days.length > 0);
  const text = typed ?? (days ? waitingMessage(place, { ...(otherDay && { days }), phone: shopPhone() }) : "");
  const contact = { mobile: place.phone };
  const readFirst = !!chat?.waits && !inInbox;
  const canAsk = !!chat && !chat.closed && !readFirst;
  const landline = isLandline(place.phone);
  /** The newest message when the person began. After a stop it is the one they can read now. */
  const [seen, setSeen] = useState(chat?.lastMessageId ?? null);
  const [attempt, setAttempt] = useState({ body: "", key: "" });
  const [asking, setAsking] = useState(false);
  async function ask() {
    const body = text.trim();
    const lastSeenMessageId = seen ?? chat?.lastMessageId;
    if (!chat || !lastSeenMessageId || !body || asking) return;
    const key = attempt.body === body ? attempt.key : crypto.randomUUID();
    setAttempt({ body, key });
    setAsking(true);
    setFailure(null);
    try {
      await askInChat(chat.id, { place, otherDay, body, idempotencyKey: key, lastSeenMessageId });
      onAsked();
    } catch (error) {
      const problem = placeFailure(error, "Not sent.");
      if (problem.code === "CONVERSATION_MOVED_ON") setSeen(null);
      setFailure(problem.code === "CONVERSATION_MOVED_ON" ? { ...problem, text: `${name} or a colleague wrote while you were writing. Read it, then send again.` }
        : problem.code ? problem : { title: "The shop did not answer.", text: "It is not known if the message was sent. Trying again sends it only once." });
      onFailed();
    } finally {
      setAsking(false);
    }
  }
  const send = (via: AskedVia, way: "SMS" | "WHATSAPP", label: string, kind: "main" | "second") => {
    const link = messageLink(contact, way, text)!;
    return <a className={`ui-button ui-button-${kind} ui-button-medium`} href={link} {...(link.startsWith("http") && { target: "_blank", rel: "noreferrer" })} onClick={() => onSent(via)}>{label}</a>;
  };
  const description = landline
    ? `${canAsk ? `${name} has a chat with us, so you can ask there. The answer then comes to the inbox. ` : ""}${formatPhone(place.phone)} is a landline, so it gets no text message or WhatsApp. Call opens your own phone. Mark the question as asked after the call.`
    : canAsk ? `${name} has a chat with us, so you can ask there. The answer then comes to the inbox. A text message goes from your own phone.` : "It opens in your own phone, and you press Send there. The answer comes to that phone.";
  return (
    <AdminDialog title={otherDay ? `Offer ${name} another day` : landline && !canAsk ? `Call ${name}` : `Write to ${name}`} description={description} busy={asking} onClose={onClose} onSubmit={() => {}}
      actions={ready && <>
        {landline ? <AdminButtonLink kind={canAsk || readFirst ? "second" : "main"} href={`tel:${place.phone}`} icon={<Phone aria-hidden="true" />}>Call</AdminButtonLink> : <>
          {send("WHATSAPP", "WHATSAPP", "WhatsApp", "second")}
          {send("TEXT", "SMS", "Text message", canAsk || readFirst ? "second" : "main")}
        </>}
        {canAsk && <AdminButton kind="main" saving={asking} disabled={!text.trim()} onClick={() => void ask()}>Send in the chat</AdminButton>}
        {readFirst && <AdminButtonLink kind="main" href={conversationHref(chat!.id)}>Open conversation</AdminButtonLink>}
      </>}>
      {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
      {readFirst && <AdminNote kind="blocking-warning" title={`${name} wrote and waits for an answer.`} text="Read it before you ask." />}
      {chat?.closed && <p>{CLOSED[chat.closed](name)}</p>}
      {otherDay && days === null && !failure && <p>Finding days with {orderLitres(place.wantedMl)} free…</p>}
      {otherDay && days?.length === 0 && <AdminNote kind="blocking-warning" title={`No day in the next two weeks has ${orderLitres(place.wantedMl)} free.`} text={`${name} keeps the place in line for ${wantedDay(place)}.`} />}
      {ready && <AdminField label={`${landline && !canAsk ? "What to say" : "Message"}, in ${place.language === "fi" ? "Finnish" : "English"}`} hint={otherDay ? "Only days with enough litres now are named. Nothing is held for them." : undefined}>{(control) => <textarea {...control} rows={5} lang={place.language} maxLength={canAsk ? MESSAGE_MAX_LENGTH : undefined} readOnly={asking} value={text} onChange={(event) => setTyped(event.target.value)} />}</AdminField>}
      {/* Copying or calling alone saves nothing: nobody knows if it was sent, or if somebody answered. */}
      {ready && <div className="ui-contact-ways">
        {landline && <AdminButton disabled={asking} onClick={() => onSent("PHONE")}>Mark as asked by phone</AdminButton>}
        {(!landline || canAsk) && <AdminButton icon={<Copy aria-hidden="true" />} onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(text), () => undefined)}>{copied && copied === text ? "Copied" : "Copy the message"}</AdminButton>}
      </div>}
    </AdminDialog>
  );
}

/** Somebody who called or wrote about a full day. `from` is the conversation they wrote in: it is filled in, and linked at once (#1207). */
export function AddDialog({ products, from, onAdded, onClose }: { products: FormProduct[]; from?: { conversationId: string; name?: string | null; phone?: string | null; language?: "fi" | "en" | null }; onAdded: (place: Place) => void; onClose: () => void }) {
  const today = shopToday();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [draft, setDraft] = useState<Omit<NewPlace, "idempotencyKey">>(() => ({ productId: products[0]?.product.id ?? "", packageId: products[0]?.packages[0]?.id ?? "", quantity: 1, fulfillmentDate: today, name: from?.name ?? "", phone: from?.phone ? formatPhone(from.phone) : "", language: from?.language ?? "fi", source: "PHONE" }));
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<PlaceFailure | null>(null);
  const set = (change: Partial<typeof draft>) => setDraft((old) => ({ ...old, ...change }));
  const packages = products.find(({ product }) => product.id === draft.productId)?.packages ?? [];
  const pack = packages.find(({ id }) => id === draft.packageId);
  const fields = failure?.fields ?? {};
  // The form asks for `phone`; a number that cannot be read is refused as `mobile`, with what is wrong with it.
  const phoneError = phoneProblemText.en[fields.mobile as PhoneProblem] ?? (fields.phone && "Write a mobile number.");
  async function save() {
    setSaving(true);
    setFailure(null);
    try {
      onAdded(await addPlace({ ...draft, idempotencyKey }, from?.conversationId));
    } catch (error) {
      setFailure(placeFailure(error, "Not added."));
    } finally {
      setSaving(false);
    }
  }
  return (
    <AdminDialog title="Add to the waiting list" description={from ? "Filled in from this conversation. The two are linked at once. This is not a reservation." : "For somebody who called or wrote about a full day. This is not a reservation."} busy={saving} onClose={onClose} onSubmit={() => void save()}
      actions={<AdminButton type="submit" kind="main" saving={saving}>Add to the list</AdminButton>}>
      {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.code === "VALIDATION_ERROR" ? "Check the fields." : failure.text} />}
      <div className="ui-customer-form">
        <AdminField label="Name" error={fields.name && "Write a name."}>{(control) => <input {...control} autoComplete="off" value={draft.name} onChange={(event) => set({ name: event.target.value })} />}</AdminField>
        <AdminField label="Mobile number" error={phoneError}>{(control) => <PhoneField {...control} home={shopCountry()} autoComplete="off" maxLength={40} value={draft.phone} onChange={(phone) => set({ phone })} />}</AdminField>
        <AdminField label="Berry">{(control) => <AdminSelect {...control} value={draft.productId} onChange={(event) => { const next = products.find(({ product }) => product.id === event.target.value); set({ productId: event.target.value, packageId: next?.packages[0]?.id ?? "", quantity: 1 }); }}>{products.map(({ product }) => <option key={product.id} value={product.id}>{product.nameEn}</option>)}</AdminSelect>}</AdminField>
        <AdminField label="Size">{(control) => <AdminSelect {...control} value={draft.packageId} onChange={(event) => set({ packageId: event.target.value, quantity: 1 })}>{packages.map((item) => <option key={item.id} value={item.id}>{item.labelEn}</option>)}</AdminSelect>}</AdminField>
        {pack?.volumeMl === 10_000 && <AdminField label="How many" error={fields.quantity}>{(control) => <input {...control} type="number" inputMode="numeric" min={1} max={100} value={draft.quantity} onChange={(event) => set({ quantity: Math.max(1, Number(event.target.value) || 1) })} />}</AdminField>}
        <AdminField label="Day" hint={draft.fulfillmentDate ? orderDay(draft.fulfillmentDate) : undefined} error={fields.fulfillmentDate}>{(control) => <input {...control} type="date" min={today} value={draft.fulfillmentDate} onChange={(event) => set({ fulfillmentDate: event.target.value })} />}</AdminField>
        <AdminField label="Language">{(control) => <AdminSelect {...control} value={draft.language} onChange={(event) => set({ language: event.target.value as "fi" | "en" })}><option value="fi">Finnish</option><option value="en">English</option></AdminSelect>}</AdminField>
        {!from && <AdminField label="Came in by">{(control) => <AdminSelect {...control} value={draft.source} onChange={(event) => set({ source: event.target.value as NewPlace["source"] })}>{STAFF_SOURCES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}</AdminSelect>}</AdminField>}
      </div>
    </AdminDialog>
  );
}

/** "Delete now", from the Archive, with a reason for the audit log. */
export function DeleteDialog({ place, onDeleted, onFailed, onClose }: { place: Place; onDeleted: () => void; /** Loads the list again, so the next try uses what changed. */ onFailed: () => void; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<PlaceFailure | null>(null);
  const [checked, setChecked] = useState(false);
  const short = reason.trim().length < 2;
  async function confirm() {
    setChecked(true);
    if (short) return;
    setSaving(true);
    setFailure(null);
    try {
      await deletePlace(place, reason);
      onDeleted();
    } catch (error) {
      setFailure(placeFailure(error, "Not deleted."));
      onFailed();
    } finally {
      setSaving(false);
    }
  }
  return (
    <AdminDialog title={`Delete ${place.name} now?`} description="The name and the number are deleted at once. An order made from this place stays. This cannot be undone." busy={saving} onClose={onClose} onSubmit={() => void confirm()}
      actions={<AdminButton type="submit" kind="danger" saving={saving}>Delete now</AdminButton>}>
      {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
      <AdminField label="Reason" hint="Do not write names or phone numbers here. The reason stays in the audit log." error={checked && short ? "Write a short reason." : undefined}>{(control) => <textarea {...control} rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />}</AdminField>
    </AdminDialog>
  );
}
