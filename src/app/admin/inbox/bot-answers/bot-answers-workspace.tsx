"use client";

import { useEffect, useRef, useState } from "react";
import { FileQuestion, MessageCircleQuestionMark, Plus } from "lucide-react";
import { permissionLabel } from "@/lib/permissions";
import { orderMoment } from "../../orders/list/order-presentation";
import { useAdminListAddress, useAdminListData, useOpenRecord } from "../../shared/use-admin-list";
import { useListDraft } from "../../shared/use-list-draft";
import { AdminButton } from "../../ui/admin-controls";
import { AdminHeaderActions } from "../../ui/admin-header-actions";
import { AdminList, AdminListPreview, AdminListState, type AdminListColumn } from "../../ui/admin-list";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { AdminConfirmDialog } from "../../ui/primitives";
import { AdminRowActionMenu, type ActionMenuItem } from "../../ui/admin-row-action-menu";
import { AnswerDialog } from "./answer-dialog";
import { AnswerPreview } from "./answer-preview";
import { AnswerBadge, answerName, helpedShare, LANGUAGE, missingLanguages, sourceOf, times } from "./bot-presentation";
import { ANSWERS_PATH, answerPath, botFailure, MISSED_PATH, saveAnswer, type AnswerDetail, type AnswerItem, type BotFailure, type MissedQuestion } from "./bot-requests";
import { DeleteAnswerDialog, OriginalDialog } from "./confirm-dialogs";
import { MissedPreview, type Teaching } from "./missed-preview";
import { TryDialog } from "./try-dialog";
import "../../customers/customers.css";
import "./bot-answers.css";

const VIEWS = ["all", "live", "text", "off", "missed"] as const;
type View = (typeof VIEWS)[number];
const ADDRESS: { views: readonly View[]; filters: Record<never, never> } = { views: VIEWS, filters: {} };
const IN_VIEW: Record<Exclude<View, "missed">, (answer: AnswerItem) => boolean> = {
  all: () => true, live: ({ kind }) => kind === "live", text: ({ kind }) => kind === "text" || kind === "own", off: ({ enabled }) => !enabled,
};
const keyOf = ({ key }: AnswerItem) => key;
/** What is open when an answer from the server arrives, which can be later than the click. */
const openNow = () => new URLSearchParams(window.location.search).get("open");

type Dialog = { kind: "EDIT" | "ORIGINAL" | "DELETE"; answer: AnswerItem } | { kind: "NEW"; missed?: MissedQuestion } | { kind: "TRY" };

/** The website chat's answers and the questions it missed (#1206). There are at most some tens of each, so the page has them all and finds, counts and pages here. */
export function BotAnswersWorkspace({ canManage }: { canManage: boolean }) {
  const [latest, change] = useAdminListAddress<View, never>(ADDRESS);
  const { address, draft, onDraft, drop, question: leaving } = useListDraft<Teaching & { text: string; saved: string }, typeof latest>(latest, change);
  const { view, open } = address;
  const teach = (teaching: Teaching) => onDraft(teaching.key || teaching.words ? { ...teaching, text: teaching.key + teaching.words, saved: "" } : null);
  const answers = useAdminListData<{ items: AnswerItem[] }>(ANSWERS_PATH, "bot-answers", "The answers");
  const missed = useAdminListData<{ items: MissedQuestion[] }>(MISSED_PATH, "bot-missed", "The questions");
  /** Turned on or off here, until the list has it, so another click never sends an old version. */
  const [turned, setTurned] = useState<Record<string, AnswerItem>>({});
  const newest = (items: AnswerItem[]) => items.map((item) => (turned[item.key]?.version ?? 0) > item.version ? turned[item.key] : item);
  const allAnswers = newest(answers.latest?.items ?? []);
  const openKey = view === "missed" ? "" : open;
  /** A new answer opens at once, before the list has it. */
  const [created, setCreated] = useState<AnswerDetail | null>(null);
  if (created && allAnswers.some(({ key }) => key === created.key)) setCreated(null);
  const answer = useOpenRecord(allAnswers.find(({ key }) => key === openKey) ?? (created?.key === openKey ? created : undefined), openKey, answers.data !== null, keyOf);
  const detail = useAdminListData<AnswerDetail>(answer ? answerPath(answer.key) : null, "bot-answer", "The answer");
  const question = view === "missed" ? missed.latest?.items.find(({ id }) => id === open) : undefined;
  // Somebody else handled the question, so there is nothing to save the choice to.
  if (draft && missed.latest && !question) drop();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [turning, setTurning] = useState<string[]>([]);
  const [failure, setFailure] = useState<(BotFailure & { key: string }) | null>(null);
  /** About a question or an answer that is not open any more, so it stays above the list until somebody closes it. */
  const [note, setNote] = useState<{ title: string; text: string; supportId?: string; about: string; view: View } | null>(null);
  const focusNext = useRef("");
  useEffect(() => {
    if (!focusNext.current || answer?.key !== focusNext.current) return;
    focusNext.current = "";
    document.querySelector<HTMLElement>(".ui-list-preview h2")?.focus();
  }, [answer?.key]);

  function reload() { answers.reload(); missed.reload(); detail.reload(); window.dispatchEvent(new Event("metsanilo:inbox-updated")); }
  const close = () => { setFailure(null); change({ open: "" }); };
  /** The button that led here goes away, so the focus moves to the answer. */
  const showAnswer = (key: string) => { setFailure(null); focusNext.current = key; change({ view: "all", q: "", open: key }); };

  async function turn(target: AnswerItem) {
    const next = !target.enabled;
    const failed = next ? "Not turned on." : "Not turned off.";
    setFailure(null);
    if (next && target.missing.length) return setFailure({ key: target.key, title: failed, text: `The question or the answer is missing in ${missingLanguages(target)}.` });
    setTurning((keys) => [...keys, target.key]);
    try {
      const saved = await saveAnswer(target, { enabled: next });
      setTurned((current) => ({ ...current, [target.key]: saved }));
      showAdminToast(next ? "Turned on." : "Turned off. The bot offers a person instead.");
    } catch (error) {
      const refused = botFailure(error, failed);
      const text = refused.fields ? Object.values(refused.fields).join(" ") : refused.text;
      if (openNow() === target.key) setFailure({ ...refused, key: target.key, text });
      else setNote({ ...refused, text: `“${answerName(target)}”: ${text}`, about: target.key, view: "all" });
    }
    setTurning((keys) => keys.filter((key) => key !== target.key));
    reload();
  }

  const q = address.q.trim().toLowerCase();
  const find = <Row,>(items: Row[] | null | undefined, words: (row: Row) => string[]) => items && items.filter((row) => !q || words(row).some((word) => word.toLowerCase().includes(q)));
  const page = <Row,>(rows: Row[] | null | undefined) => ({ rows: rows?.slice((address.page - 1) * address.pageSize, address.page * address.pageSize) ?? null, total: rows?.length ?? 0 });
  const counts = (["all", "live", "text", "off"] as const).map((id) => answers.latest ? allAnswers.filter(IN_VIEW[id]).length : undefined);
  const shared = {
    views: [
      { id: "all" as const, label: "All", count: counts[0] }, { id: "live" as const, label: "From shop data", count: counts[1] }, { id: "text" as const, label: "Texts", count: counts[2] },
      { id: "off" as const, label: "Turned off", count: counts[3] }, { id: "missed" as const, label: "Not understood", count: missed.latest?.items.length },
    ],
    view, search: { label: "Question", value: address.q }, page: address.page, pageSize: address.pageSize, openId: open, onChange: (update: Parameters<typeof change>[0]) => { setFailure(null); change(update); },
    notice: <>
      {!canManage && <AdminNote kind="information" id="bot-answers-view-only" title="You can look, but not change the bot’s answers." text={`Ask an admin for the permission “${permissionLabel("inbox.manage")}”.`} />}
      {note && <AdminNote kind="partial-failure" title={note.title} text={note.text} supportId={note.supportId} onClose={() => setNote(null)}
        action={<AdminButton size="small" onClick={() => { setNote(null); if (note.view === "missed") change({ view: "missed", q: "", open: note.about }); else showAnswer(note.about); }}>Open the {note.view === "missed" ? "question" : "answer"}</AdminButton>} />}
    </>,
  };

  const menuItems = (item: AnswerItem): ActionMenuItem[] => canManage ? [
    ...(item.kind === "text" && item.changed ? [{ id: "original", label: "Use the original text", onClick: () => setDialog({ kind: "ORIGINAL", answer: item }) }] : []),
    ...(item.kind === "own" ? [{ id: "delete", label: "Delete", danger: true, onClick: () => setDialog({ kind: "DELETE", answer: item }) }] : []),
  ] : [];
  const gone = (title: string, text: string) => <AdminListPreview id={open} title="Bot answers" onClose={close}><AdminListState icon={<FileQuestion aria-hidden="true" />} title={title} text={text}><AdminButton onClick={close}>Back to the list</AdminButton></AdminListState></AdminListPreview>;

  const answerColumns: Array<AdminListColumn<AnswerItem>> = [
    { id: "question", label: "Question", cell: (item) => <strong>{answerName(item)}</strong> },
    { id: "source", label: "Answer comes from", width: "28%", wide: true, cell: (item) => <span className="ui-list-line">{sourceOf(item)}</span> },
    { id: "asked", label: "Asked", width: "74px", align: "right", cell: ({ asked }) => asked },
    { id: "helped", label: "Helped", width: "78px", align: "right", cell: helpedShare },
    { id: "status", label: "Status", width: "160px", cell: (item) => <AnswerBadge answer={item} /> },
  ];
  const missedColumns: Array<AdminListColumn<MissedQuestion>> = [
    { id: "question", label: "Question", cell: ({ text, language }) => <strong lang={language}>{text}</strong> },
    { id: "language", label: "Language", width: "100px", wide: true, cell: ({ language }) => LANGUAGE[language] },
    { id: "asked", label: "Asked", width: "90px", cell: ({ count }) => times(count) },
    { id: "last", label: "Last time", width: "130px", cell: ({ lastAskedAt }) => orderMoment(lastAskedAt) },
  ];

  return <main className="contents">
    <AdminHeaderActions>
      <AdminButton className="ui-header-new" icon={<MessageCircleQuestionMark aria-hidden="true" />} onClick={() => setDialog({ kind: "TRY" })}><span>Try a question</span></AdminButton>
      {canManage && <AdminButton kind="main" className="ui-header-new" icon={<Plus aria-hidden="true" />} onClick={() => setDialog({ kind: "NEW" })}><span>New<span> answer</span></span></AdminButton>}
    </AdminHeaderActions>
    {view === "missed"
      ? <AdminList<MissedQuestion, View, never> {...shared} {...page(find(missed.data?.items, ({ text }) => [text]))} one="question" many="questions" failure={missed.failure} onRetry={missed.retry} rowId={({ id }) => id} columns={missedColumns}
        phoneRow={({ text, language, count, lastAskedAt }) => <><strong lang={language}>{text}</strong><span>Asked {times(count)}, {orderMoment(lastAskedAt)}</span></>}
        empty={{ title: "No questions to go through", text: "Questions the bot does not know show up here.", done: true }}
        preview={open && (question ? <MissedPreview key={question.id} question={question} answers={allAnswers} canManage={canManage} teaching={draft ?? { key: "", words: "" }} onTeaching={teach} onClose={close} onNew={() => setDialog({ kind: "NEW", missed: question })}
          onFailed={(refused) => {
            if (openNow() !== question.id) setNote({ ...refused, text: `“${question.text}”: ${refused.fields ? Object.values(refused.fields).join(" ") : refused.text}`, about: question.id, view: "missed" });
            reload();
          }}
          onIgnored={() => { showAdminToast("Removed from the list."); if (openNow() === question.id) { drop(); close(); } reload(); }}
          onTaught={(taught, outcome) => {
            if (outcome.taught) showAdminToast(taught.enabled ? "Saved." : "Saved. The answer is turned off, so the bot offers a person.");
            else setNote({ title: "Saved, but not enough.", about: taught.key, view: "all", text: `${outcome.reached ? `The question still leads to “${outcome.reached}”.` : `The question does not lead to “${answerName(taught)}” yet.`} Add another word.` });
            // Another question may be open by now, with a choice of its own.
            if (openNow() === question.id) { drop(); close(); }
            reload();
          }} /> : missed.latest && gone("Somebody has already handled this question", "It is no longer in the list."))} />
      : <AdminList<AnswerItem, View, never> {...shared} {...page(find(answers.data && newest(answers.data.items).filter(IN_VIEW[view]), (item) => [item.question.fi, item.question.en, item.answer.fi, item.answer.en, ...item.words]))} one="answer" many="answers" failure={answers.failure} onRetry={answers.retry} rowId={keyOf} columns={answerColumns}
        phoneRow={(item) => <span className="ui-customer-phone-row ui-bot-phone-row">
          <span><span className="ui-customer-name"><strong>{answerName(item)}</strong></span><small>{sourceOf(item)}, asked {times(item.asked)}</small></span>
          <span><AnswerBadge answer={item} /></span>
        </span>}
        empty={{ title: "Nothing is turned off", text: "The bot uses every answer.", done: true }}
        preview={open && (answer ? <AnswerPreview answer={answer} detail={detail.data} detailFailure={detail.failure} canManage={canManage} failure={failure?.key === answer.key ? failure : null} saving={turning.includes(answer.key)}
          menu={menuItems(answer).length > 0 && <AdminRowActionMenu compact="row" label={`More actions for ${answerName(answer)}`} items={menuItems(answer)} />}
          onEdit={() => setDialog({ kind: "EDIT", answer })} onTurn={() => void turn(answer)} onRetry={detail.retry} onClose={close} /> : answers.latest && gone("This answer does not exist", "It may have been deleted."))} />}

    {leaving && <AdminConfirmDialog open title="Leave without saving?" description="What you chose for this question is not saved." confirmLabel="Discard it" cancelLabel="Keep writing" destructive onCancel={leaving.onStay} onConfirm={leaving.onDiscard} />}
    {dialog?.kind === "TRY" && <TryDialog onClose={() => setDialog(null)} />}
    {(dialog?.kind === "EDIT" || dialog?.kind === "NEW") && <AnswerDialog answer={dialog.kind === "EDIT" ? dialog.answer : undefined} missed={dialog.kind === "NEW" ? dialog.missed : undefined} onClose={() => setDialog(null)} onChangedElsewhere={reload}
      onSaved={(saved) => {
        const isNew = dialog.kind === "NEW";
        setDialog(null);
        setFailure(null);
        showAdminToast(saved.enabled ? "Saved." : "Saved. The bot does not use this answer.");
        // The new answer deleted the question, so its choice has nowhere to go.
        if (dialog.kind === "NEW" && dialog.missed) drop();
        if (isNew) { setCreated(saved); showAnswer(saved.key); }
        reload();
      }} />}
    {dialog?.kind === "ORIGINAL" && <OriginalDialog answer={allAnswers.find(({ key }) => key === dialog.answer.key) ?? dialog.answer} onClose={() => setDialog(null)} onFailed={reload} onDone={() => { setDialog(null); showAdminToast("The original text is back."); reload(); }} />}
    {dialog?.kind === "DELETE" && <DeleteAnswerDialog answer={allAnswers.find(({ key }) => key === dialog.answer.key) ?? dialog.answer} onClose={() => setDialog(null)} onFailed={reload} onDone={() => { setDialog(null); showAdminToast("Deleted"); close(); reload(); }} />}
  </main>;
}
