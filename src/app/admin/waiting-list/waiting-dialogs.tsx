"use client";

import { useEffect, useState } from "react";
import { Copy } from "lucide-react";
import { waitingMessage } from "@/domain/order-message";
import { formatPhone } from "@/domain/phone-number";
import { orderDay, orderLitres } from "../orders/list/order-presentation";
import type { FormProduct } from "../orders/form/order-form-model";
import "../orders/detail/contact-customer.css";
import { messageLink } from "../shared/message-link";
import { shopToday } from "../shared/shop-location";
import { AdminButton, AdminField, AdminSelect } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { AdminDialog } from "../ui/primitives";
import { addPlace, deletePlace, loadOtherDays, placeFailure, type AskedVia, type NewPlace, type Place, type PlaceFailure } from "./waiting-list-requests";
import { firstName, STAFF_SOURCES, wantedDay } from "./waiting-presentation";

/** The most days one message names. */
const DAYS_IN_MESSAGE = 3;

/**
 * Write, or Offer another day: a ready message in the person's language, opened in staff's own phone. Pressing Text
 * message or WhatsApp also saves that they were asked (#1197); the link opens whatever the save does.
 */
export function WriteDialog({ place, otherDay, onSent, onClose }: { place: Place; otherDay: boolean; onSent: (via: AskedVia) => void; onClose: () => void }) {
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
  const text = typed ?? (days ? waitingMessage(place, otherDay ? { days } : {}) : "");
  const contact = { mobile: place.phone };
  const send = (via: AskedVia, way: "SMS" | "WHATSAPP", label: string, kind: "main" | "second") => {
    const link = messageLink(contact, way, text)!;
    return <a className={`ui-button ui-button-${kind} ui-button-medium`} href={link} {...(link.startsWith("http") && { target: "_blank", rel: "noreferrer" })} onClick={() => onSent(via)}>{label}</a>;
  };
  return (
    <AdminDialog title={otherDay ? `Offer ${name} another day` : `Write to ${name}`} description="It opens in your own phone, and you press Send there. The answer comes to that phone." onClose={onClose} onSubmit={() => {}}
      actions={ready && <>
        {send("WHATSAPP", "WHATSAPP", "WhatsApp", "second")}
        {send("TEXT", "SMS", "Text message", "main")}
      </>}>
      {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
      {otherDay && days === null && !failure && <p>Finding days with {orderLitres(place.wantedMl)} free…</p>}
      {otherDay && days?.length === 0 && <AdminNote kind="blocking-warning" title={`No day in the next two weeks has ${orderLitres(place.wantedMl)} free.`} text={`${name} keeps the place in line for ${wantedDay(place)}.`} />}
      {ready && <AdminField label={`Message, in ${place.language === "fi" ? "Finnish" : "English"}`} hint={otherDay ? "Only days with enough litres now are named. Nothing is held for them." : undefined}>{(control) => <textarea {...control} rows={5} lang={place.language} value={text} onChange={(event) => setTyped(event.target.value)} />}</AdminField>}
      {/* Copying alone saves nothing: nobody knows if it was sent. */}
      {ready && <div className="ui-contact-ways"><AdminButton icon={<Copy aria-hidden="true" />} onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(text), () => undefined)}>{copied && copied === text ? "Copied" : "Copy the message"}</AdminButton></div>}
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
        <AdminField label="Mobile number" error={fields.phone && "Write a mobile number."}>{(control) => <input {...control} type="tel" autoComplete="off" value={draft.phone} onChange={(event) => set({ phone: event.target.value })} />}</AdminField>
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
