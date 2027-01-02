"use client";

import { useState } from "react";
import { firstName, READY_TEXTS, readyText } from "@/domain/order-message";
import type { Locale } from "@/lib/format";
import { AdminSegmented } from "../ui/admin-controls";
import { AdminDialog } from "../ui/primitives";
import { knownCustomer } from "./inbox-presentation";
import type { ConversationDetail } from "./inbox-requests";

/** Texts to begin a reply with, in the customer's language (#1204). Choosing one sends nothing. */
export function ReadyTextsDialog({ detail, onChoose, onClose }: { detail: ConversationDetail; onChoose: (text: string) => void; onClose: () => void }) {
  const known = detail.language ?? knownCustomer(detail)?.language;
  const [language, setLanguage] = useState<Locale>(known === "en" ? "en" : "fi");
  // The saved name only after somebody checked who is writing.
  const name = firstName((detail.customerLink.checked ? detail.name : detail.contact.name) ?? "");
  return <AdminDialog title="Ready texts" description="You can still change the text before you send it." onClose={onClose} onSubmit={() => undefined}>
    <AdminSegmented label="Language" value={language} options={[{ value: "fi", label: "Finnish" }, { value: "en", label: "English" }]} onChange={setLanguage} />
    <div className="ui-inbox-ready">{READY_TEXTS.map(({ key, title }) => {
      const text = readyText(key, { language, name, pickup: detail.pickup[language] });
      return <button key={key} type="button" onClick={() => onChoose(text)}><strong>{title}</strong><span lang={language}>{text}</span></button>;
    })}</div>
  </AdminDialog>;
}
