"use client";

import { useRef, useState } from "react";
import type { Locale } from "@/lib/format";
import { AdminButton, AdminField } from "../../ui/admin-controls";
import { AdminNote } from "../../ui/admin-messages";
import { AdminDialog } from "../../ui/primitives";
import { answerName, LANGUAGE, readWordsText, sourceOf, wordsText } from "./bot-presentation";
import { botFailure, createAnswer, loadAnswer, saveAnswer, whoChanged, type AnswerDetail, type AnswerFields, type AnswerItem, type BotFailure, type MissedQuestion } from "./bot-requests";

type Draft = { questionFi: string; questionEn: string; answerFi: string; answerEn: string; words: string; enabled: boolean };
type TextName = Exclude<keyof Draft, "enabled">;
const TEXTS: TextName[] = ["questionFi", "questionEn", "answerFi", "answerEn", "words"];
const draftOf = (answer?: AnswerItem): Draft => ({
  questionFi: answer?.question.fi ?? "", questionEn: answer?.question.en ?? "", answerFi: answer?.answer.fi ?? "", answerEn: answer?.answer.en ?? "",
  words: wordsText(answer?.words ?? []), enabled: answer?.enabled ?? true,
});
const same = (name: keyof Draft, one: Draft, other: Draft) => name === "words" ? wordsText(readWordsText(one.words)) === wordsText(readWordsText(other.words))
  : name === "enabled" ? one.enabled === other.enabled : one[name].trim() === other[name].trim();

/**
 * One form for a new answer and for each kind of answer. A live one has no field for facts, only for a sentence after
 * them. When a colleague saved first, what was typed here stays, and theirs stands under a field that both changed.
 */
export function AnswerDialog({ answer, missed, onSaved, onChangedElsewhere, onClose }: {
  /** Missing for a new answer. */
  answer?: AnswerItem;
  /** The missed question a new answer is for. Shown only to read: a customer's sentence is not kept (#1206). */
  missed?: MissedQuestion;
  onSaved: (saved: AnswerDetail) => void;
  /** The list behind the dialog is out of date. */
  onChangedElsewhere: () => void;
  onClose: () => void;
}) {
  const kind = answer?.kind ?? "own";
  const [base, setBase] = useState(answer);
  const [draft, setDraft] = useState(() => draftOf(answer));
  const [theirs, setTheirs] = useState<{ who: string; values: Partial<Record<TextName, string>> } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<BotFailure | null>(null);
  const [saving, setSaving] = useState(false);
  /** Another try after a lost answer makes no second one. */
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const form = useRef<HTMLDivElement>(null);
  const before = draftOf(base);

  function set(values: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...values }));
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([name]) => !(name in values) && !("enabled" in values))));
  }

  async function takeLatest(refused: BotFailure) {
    const latest = await loadAnswer(base!.key).catch(() => null);
    if (!latest) return setFailure(refused);
    const now = draftOf(latest);
    const changedHere = (name: keyof Draft) => !same(name, draft, before);
    // An earlier try was saved and only its answer was lost.
    if ((Object.keys(draft) as Array<keyof Draft>).every((name) => !changedHere(name) || same(name, now, draft))) return onSaved(latest);
    const both = TEXTS.filter((name) => changedHere(name) && !same(name, now, before) && !same(name, now, draft));
    setDraft({ ...now, ...Object.fromEntries((Object.keys(draft) as Array<keyof Draft>).filter(changedHere).map((name) => [name, draft[name]])) });
    setTheirs({ who: refused.conflict!.updatedBy ?? "Somebody else", values: Object.fromEntries(both.map((name) => [name, now[name]])) });
    setBase(latest);
    setFailure({ title: "Not saved yet.", text: `${whoChanged(refused.conflict!)} Your text is kept. Check it and save again.` });
  }

  async function submit() {
    setFailure(null);
    setErrors({});
    const changed = (Object.keys(draft) as Array<keyof Draft>).filter((name) => !base || !same(name, draft, before));
    if (!changed.length) return onClose();
    const values = Object.fromEntries(changed.map((name) => [name, name === "words" ? readWordsText(draft.words) : draft[name]])) as AnswerFields;
    setSaving(true);
    try {
      return onSaved(base ? await saveAnswer(base, values) : await createAnswer({ ...values, idempotencyKey, ...(missed && { unknownQuestionId: missed.id }) }));
    } catch (error) {
      const refused = botFailure(error, "Not saved.");
      if (refused.conflict) await takeLatest(refused);
      else if (!base && !refused.code) setFailure({ ...refused, text: "It is not known if the answer was saved. Your text is still here, and trying again saves it only once." });
      else {
        const fields = refused.fields ?? {};
        const count = Object.keys(fields).length;
        setErrors(fields);
        setFailure(count ? { title: "Not saved.", text: `Fix ${count} ${count === 1 ? "field" : "fields"}.` } : refused);
        if (count) setTimeout(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      }
      onChangedElsewhere();
    }
    setSaving(false);
  }

  const underField = (name: TextName, help?: string) => {
    const other = theirs?.values[name];
    return help || other !== undefined ? <>{help}{other !== undefined && <strong className="ui-bot-theirs">{help && " "}{theirs!.who} wrote: {other || "nothing"}</strong>}</> : undefined;
  };
  const language = (locale: Locale) => {
    const [question, text] = locale === "fi" ? ["questionFi", "answerFi"] as const : ["questionEn", "answerEn"] as const;
    return <div>
      {kind === "own" && <AdminField label={`Question in ${LANGUAGE[locale]}`} hint={underField(question)} error={errors[question]}>{(control) => <input {...control} readOnly={saving} lang={locale} autoComplete="off" value={draft[question]} onChange={(event) => set({ [question]: event.target.value })} />}</AdminField>}
      <AdminField label={kind === "live" ? `Extra sentence in ${LANGUAGE[locale]}` : `Answer in ${LANGUAGE[locale]}`} hint={underField(text)} error={errors[text]}>{(control) => <textarea {...control} readOnly={saving} lang={locale} rows={kind === "live" ? 3 : 5} value={draft[text]} onChange={(event) => set({ [text]: event.target.value })} />}</AdminField>
    </div>;
  };
  // Both languages say the same, so a change in one alone is worth a second look.
  const only = base && kind !== "off" ? (["fi", "en"] as const).filter((locale) => !same(locale === "fi" ? "answerFi" : "answerEn", draft, before)) : [];
  const other = only[0] === "fi" ? "en" : "fi";
  const oneLanguage = only.length === 1 && before[other === "fi" ? "answerFi" : "answerEn"];
  const known = base?.knownWords.join(", ");

  return <AdminDialog title={answer ? answerName(answer) : "New answer"} busy={saving} onClose={onClose} onSubmit={() => void submit()}
    description={kind === "live" ? `This answer is built from ${sourceOf(answer!)}. Change the facts there. Here you can add a sentence of your own.` : kind === "off" ? "The bot says that it does not answer this. Add words that are not about the shop." : "The customer sees the text as it is."}
    actions={<AdminButton type="submit" kind="main" saving={saving}>Save</AdminButton>}>
    {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} supportId={failure.supportId} />}
    {missed && <div className="ui-bot-part"><h3>A customer asked</h3><p lang={missed.language}>{missed.text}</p><p className="ui-field-hint">Write the question in your own words. The customer’s own is deleted when you save.</p></div>}
    <div ref={form} className="ui-bot-form">
      {kind !== "off" && <div className="ui-bot-pair">{language("fi")}{language("en")}</div>}
      {kind === "live" && <p className="ui-field-hint">The sentence comes after the facts. Do not write prices, days or amounts here.</p>}
      {oneLanguage && <AdminNote kind="blocking-warning" text={`You changed only the ${LANGUAGE[only[0]]} text. Check that the ${LANGUAGE[other]} one says the same.`} />}
      {answer?.key !== "berry" && <AdminField label={kind === "own" ? "Words that lead here" : "More words that lead here"} error={errors.words}
        hint={underField("words", `Put a comma between words. A star means any ending: puhd* finds puhdas and puhdistettu.${known ? ` The bot already knows: ${known}.` : ""}`)}>{(control) => <input {...control} readOnly={saving} autoComplete="off" autoCapitalize="none" spellCheck={false} value={draft.words} onChange={(event) => set({ words: event.target.value })} />}</AdminField>}
      {kind !== "off" && <label className="ui-bot-check"><input type="checkbox" disabled={saving} checked={draft.enabled} onChange={(event) => set({ enabled: event.target.checked })} /><span>The bot uses this answer</span></label>}
    </div>
  </AdminDialog>;
}
