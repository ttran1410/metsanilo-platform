"use client";

import { useRef, useState } from "react";
import { AdminButton, AdminField, AdminSelect } from "../../ui/admin-controls";
import { AdminListPreview } from "../../ui/admin-list";
import { AdminNote } from "../../ui/admin-messages";
import { answerName, readWordsText, times, wordsText } from "./bot-presentation";
import { botFailure, ignoreQuestion, teachBot, type AnswerItem, type BotFailure, type MissedQuestion } from "./bot-requests";

/** "lahjakort*" finds "lahjakortteja". */
const finds = (pattern: string, word: string) => pattern.endsWith("*") ? pattern.length > 1 && word.startsWith(pattern.slice(0, -1).toLowerCase()) : pattern.toLowerCase() === word;

/** What staff chose and typed for a question. Empty when there is nothing to lose. */
export type Teaching = { key: string; words: string };

/** A question the bot did not know: choose its answer and the words that decide, write a new answer, or ignore it. */
export function MissedPreview({ question, answers, canManage, teaching: { key, words: text }, onTeaching, onTaught, onIgnored, onNew, onFailed, onClose }: {
  question: MissedQuestion;
  answers: AnswerItem[];
  canManage: boolean;
  /** Held by the page, which asks before it leaves a choice behind (#1518). */
  teaching: Teaching;
  onTeaching: (teaching: Teaching) => void;
  onTaught: (answer: AnswerItem, outcome: { reached: string | null; taught: boolean }) => void;
  onIgnored: () => void;
  onNew: () => void;
  /** The person may have opened another question meanwhile. */
  onFailed: (failure: BotFailure) => void;
  onClose: () => void;
}) {
  const setKey = (next: string) => onTeaching({ key: next, words: text });
  const setText = (next: string) => onTeaching({ key, words: next });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<BotFailure | null>(null);
  const [running, setRunning] = useState<"TEACH" | "IGNORE" | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const words = readWordsText(text);

  const corrected = (name: string) => setErrors((current) => Object.fromEntries(Object.entries(current).filter(([field]) => field !== name)));
  function refuse(fields: Record<string, string>) {
    setErrors(fields);
    setTimeout(() => body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  }
  async function run(action: "TEACH" | "IGNORE") {
    if (running) return;
    setFailure(null);
    setErrors({});
    const answer = answers.find((one) => one.key === key);
    if (action === "TEACH" && (!answer || !words.length)) return refuse({ ...(!answer && { key: "Choose an answer." }), ...(!words.length && { words: "Choose at least one word." }) });
    setRunning(action);
    try {
      if (action === "IGNORE") { await ignoreQuestion(question.id); return onIgnored(); }
      return onTaught(answer!, await teachBot(question.id, key, words));
    } catch (error) {
      const refused = botFailure(error, action === "IGNORE" ? "Not removed." : "Not saved.");
      if (refused.fields) refuse(refused.fields); else setFailure(refused);
      onFailed(refused);
    }
    setRunning(null);
  }

  return <AdminListPreview id={question.id} title={question.text} titleLang={question.language} onClose={onClose} actions={canManage && <>
    <AdminButton kind="main" saving={running === "TEACH"} disabled={running === "IGNORE"} onClick={() => void run("TEACH")}>Save</AdminButton>
    <AdminButton disabled={running !== null} onClick={onNew}>New answer</AdminButton>
    <AdminButton kind="quiet" disabled={running === "TEACH"} aria-busy={running === "IGNORE" || undefined} onClick={() => void run("IGNORE")}>Ignore</AdminButton>
  </>}>
    {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} supportId={failure.supportId} />}
    <p className="ui-bot-asked">Asked {times(question.count)}. Phone numbers and emails are removed, and the question is deleted after 30 days.</p>
    {canManage && <div ref={body} className="ui-bot-form">
      <AdminField label="Which answer fits?" error={errors.key}>{(control) => <AdminSelect {...control} value={key} onChange={(event) => { setKey(event.target.value); corrected("key"); }}>
        <option value="">Choose an answer</option>
        {answers.filter((answer) => answer.key !== "berry").map((answer) => <option key={answer.key} value={answer.key}>{answerName(answer)}{answer.enabled ? "" : " (turned off)"}</option>)}
      </AdminSelect>}</AdminField>
      {question.words.length > 0 && <fieldset className="ui-bot-words"><legend>Which words decide?</legend><div>{question.words.map((word) => <label key={word}>
        <input type="checkbox" checked={words.some((pattern) => finds(pattern, word))} onChange={(event) => { setText(wordsText(event.target.checked ? [...words, word] : words.filter((pattern) => !finds(pattern, word)))); corrected("words"); }} /><span lang={question.language}>{word}</span>
      </label>)}</div></fieldset>}
      <AdminField label={question.words.length ? "Words to save" : "Which words decide?"} error={errors.words} hint={`${question.words.length ? "" : "The bot knows each word of this question already. Two words together can decide. "}Shorten Finnish words and add a star: lahjakort*. Never choose a person’s name.`}>
        {(control) => <input {...control} lang={question.language} autoComplete="off" autoCapitalize="none" spellCheck={false} value={text} onChange={(event) => { setText(event.target.value); corrected("words"); }} />}
      </AdminField>
    </div>}
  </AdminListPreview>;
}
