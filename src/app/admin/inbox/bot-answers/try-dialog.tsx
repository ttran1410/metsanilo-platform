"use client";

import { useRef, useState } from "react";
import type { Locale } from "@/lib/format";
import { AdminButton, AdminField, AdminSegmented } from "../../ui/admin-controls";
import { AdminNote } from "../../ui/admin-messages";
import { AdminDialog } from "../../ui/primitives";
import { buttonLabel, foundWord, Say } from "./bot-presentation";
import { askBot, botFailure, type BotFailure, type Tried } from "./bot-requests";

/** What happened when the question reached no answer of its own. */
const OUTCOME: Record<Tried["kind"], string> = {
  topic: "An answer", berry: "One berry", careful: "Sent to a person at once", person: "Asked for a person", off: "Not about the shop", none: "The bot did not know",
  other: "A berry the shop does not sell", which: "The bot asks back", hello: "Greeting", thanks: "Thanks",
};

/** What the bot would say. Nothing is counted or kept, and it works while the chat is off. */
export function TryDialog({ onClose }: { onClose: () => void }) {
  const [question, setQuestion] = useState("");
  const [locale, setLocale] = useState<Locale>("fi");
  const [tried, setTried] = useState<{ result: Tried; locale: Locale } | null>(null);
  const [failure, setFailure] = useState<BotFailure | null>(null);
  const [empty, setEmpty] = useState(false);
  const [trying, setTrying] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const latest = useRef(0);

  async function ask(language = locale) {
    if (!question.trim()) { setEmpty(true); return field.current?.focus(); }
    const asked = ++latest.current;
    setTrying(true);
    setFailure(null);
    try {
      const result = await askBot(question.trim(), language);
      if (asked === latest.current) setTried({ result, locale: language });
    } catch (error) {
      if (asked !== latest.current) return;
      const refused = botFailure(error, "Not tried.");
      setTried(null);
      setFailure(refused.code ? refused : { ...refused, text: "Nothing was saved. Check your connection and try again." });
    }
    if (asked === latest.current) setTrying(false);
  }
  const result = tried?.result;
  return <AdminDialog title="Try a question" description="Nothing is saved, and no customer sees it." cancelLabel="Close" unsaved={false} onClose={onClose} onSubmit={() => { if (!trying) void ask(); }}
    actions={<AdminButton type="submit" kind="main" aria-busy={trying || undefined} aria-disabled={trying || undefined}>{trying ? "Trying…" : "Try"}</AdminButton>}>
    <AdminField label="Question in Finnish or English" error={empty ? "Write a question." : undefined}>{(control) => <input {...control} ref={field} data-first-focus autoComplete="off" maxLength={500} value={question} onChange={(event) => { setQuestion(event.target.value); setEmpty(false); }} />}</AdminField>
    <div className="ui-bot-language"><AdminSegmented label="The bot answers in" value={locale} options={[{ value: "fi", label: "Answer in Finnish" }, { value: "en", label: "Answer in English" }]} onChange={(next) => { setLocale(next); if (tried) void ask(next); }} /></div>
    {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} supportId={failure.supportId} />}
    <div role="status">{result && <div className="ui-bot-part">
      <h3>{result.name ?? OUTCOME[result.kind]}</h3>
      {result.found.length > 0 && <p>Found by: {result.found.map((word) => foundWord(word, tried.locale)).join(", ")}</p>}
      {result.turnedOff && <p>This answer is turned off, so the bot offers a person.</p>}
      <Say blocks={result.answer.blocks} locale={tried.locale} />
      {result.answer.next.length > 0 && <p className="ui-field-hint">Buttons under it: <span lang={tried.locale}>{result.answer.next.map((button) => buttonLabel(button, tried.locale)).join(" · ")}</span></p>}
    </div>}</div>
  </AdminDialog>;
}
