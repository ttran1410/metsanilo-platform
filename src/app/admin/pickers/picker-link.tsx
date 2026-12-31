"use client";

import { useEffect, useState } from "react";
import { Copy, MessageSquare } from "lucide-react";
import { firstName } from "@/domain/order-message";
import { formatPhone } from "@/domain/phone-number";
import type { Picker } from "@/domain/pickers";
import type { Locale } from "@/lib/format";
import { AdminDialog } from "../presentation";
import { messageLink, type MessageWay } from "../shared/message-link";
import { AdminButton, AdminField } from "../ui/admin-controls";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { loadPickerLink, pickerFailure, type PickerFailure } from "./picker-requests";
import "../orders/detail/contact-customer.css";

/** What `POST /api/admin/pickers/{id}/link` answers: the address without the website, in the picker's language. */
export type PickerLink = { path: string; locale: Locale; shopName: string };

/** Where the link goes in the message. Staff may move it, never lose it. */
const PLACE = "[linkki]";

const greeting = (name: string, { locale, shopName }: PickerLink) => locale === "en"
  ? `Hello ${name}! Welcome to pick berries with us. On your own page you see the trips and answer them: ${PLACE}\n${shopName}`
  : `Hei ${name}! Tervetuloa poimimaan kanssamme. Omalta sivultasi näet retket ja vastaat niihin: ${PLACE}\nTerveisin ${shopName}`;

const WAYS: Array<[MessageWay, string]> = [["SMS", "Open text message"], ["WHATSAPP", "Open WhatsApp"]];

/**
 * Staff send a picker their private link from their own phone (#1190): the shop sends nothing and keeps no message.
 * Without `link` it asks for the link, which makes one the first time; "Make a new link" gives the new one.
 */
export function PickerLinkDialog({ picker, link: given, onClose }: { picker: Picker; link?: PickerLink; onClose: () => void }) {
  const name = firstName(picker.name);
  const [link, setLink] = useState<PickerLink | null>(given ?? null);
  const [failure, setFailure] = useState<PickerFailure | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (given) return;
    let current = true;
    loadPickerLink(picker.id).then((loaded) => { if (current) setLink(loaded); }, (error: unknown) => { if (current) setFailure(pickerFailure(error, "The link did not load.")); });
    return () => { current = false; };
  }, [given, picker.id, attempt]);

  const text = typed ?? (link ? greeting(name, link) : "");
  const ready = text.includes(PLACE);
  const message = link ? text.replace(PLACE, `${window.location.origin}${link.path}`) : "";
  const copy = () => void navigator.clipboard.writeText(message).then(() => showAdminToast("Message copied"), () => showAdminToast("The message was not copied. Try again."));

  return <AdminDialog title={`Send ${name} the private link`} description={`${picker.name}, ${formatPhone(picker.mobile)}`} cancelLabel="Close" unsaved={false} onClose={onClose} onSubmit={() => undefined} actions={() => null}>
    {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} action={<AdminButton size="small" onClick={() => { setFailure(null); setAttempt((count) => count + 1); }}>Try again</AdminButton>} />}
    {!link && !failure && <p>Getting the link…</p>}
    {link && <>
      <AdminField label="Message" hint={`${PLACE} becomes ${name}’s own link. You send it from your own phone.`} error={ready ? undefined : `The message has no link. Write ${PLACE} where it should be.`}>
        {(control) => <textarea {...control} rows={6} lang={link.locale} value={text} onChange={(event) => setTyped(event.target.value)} />}
      </AdminField>
      <div className="ui-contact-ways">
        {WAYS.map(([way, label]) => {
          const href = ready && messageLink(picker, way, message);
          return href
            ? <a key={way} className="ui-button ui-button-second ui-button-medium" href={href} {...(href.startsWith("http") && { target: "_blank", rel: "noreferrer" })}><MessageSquare aria-hidden="true" />{label}</a>
            : <AdminButton key={way} icon={<MessageSquare aria-hidden="true" />} disabled>{label}</AdminButton>;
        })}
        <AdminButton icon={<Copy aria-hidden="true" />} disabled={!ready} onClick={copy}>Copy the message</AdminButton>
      </div>
    </>}
  </AdminDialog>;
}
