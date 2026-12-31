import type { ReactNode } from "react";
import { AdminButton } from "../../ui/admin-controls";
import { AdminListPreview } from "../../ui/admin-list";
import { AdminNote } from "../../ui/admin-messages";
import type { AdminQueryFailure } from "../../shared/admin-query-result";
import { AnswerBadge, answerName, helpedShare, missingLanguages, Say, sourceOf } from "./bot-presentation";
import type { AnswerDetail, AnswerItem, BotFailure } from "./bot-requests";

const Part = ({ title, children }: { title: ReactNode; children: ReactNode }) => <section className="ui-bot-part"><h3>{title}</h3>{children}</section>;

/** One answer beside the list: where it comes from, what customers read in both languages, and the words that lead to it. */
export function AnswerPreview({ answer, detail, detailFailure, canManage, menu, failure, saving, onEdit, onTurn, onRetry, onClose }: {
  answer: AnswerItem;
  /** What customers read. It comes a moment after the row. */
  detail: AnswerDetail | null;
  detailFailure: AdminQueryFailure | null;
  canManage: boolean;
  menu: ReactNode;
  failure: BotFailure | null;
  /** It is being turned on or off. */
  saving: boolean;
  onEdit: () => void;
  onTurn: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const { kind, key, enabled, question, words, knownWords } = answer;
  // Out of season both say only that, without a berry.
  const example = (key === "days" || key === "berry") && detail?.shown.en.some((block) => block.kind !== "text");
  const say = (locale: "fi" | "en") => answer.missing.includes(locale) && !answer.answer[locale] ? <p>Not written yet.</p>
    : detail ? <Say blocks={detail.shown[locale]} locale={locale} /> : !detailFailure && <i className="ui-list-shape" aria-hidden="true" />;
  return <AdminListPreview id={key} title={answerName(answer)} badge={<AnswerBadge answer={answer} />} menu={menu} onClose={onClose}
    actions={canManage && <>
      <AdminButton kind="main" disabled={saving} onClick={onEdit}>Edit</AdminButton>
      {kind !== "off" && <AdminButton saving={saving} onClick={onTurn}>{enabled ? "Turn off" : "Turn on"}</AdminButton>}
    </>}>
    {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} supportId={failure.supportId} />}
    {kind === "live" ? <p>Built from <strong>{sourceOf(answer)}</strong>. Change the facts there{enabled && " and the bot says the new ones at once"}.</p>
      : kind === "off" ? <p>The bot says that it does not answer this, and names what it can help with.</p>
      : enabled && !answer.missing.length && <p>The bot says this text as it is.</p>}
    {answer.missing.length > 0 ? <p>The bot does not use it yet. The question or the answer is missing in {missingLanguages(answer)}.</p>
      : !enabled && <p>It is turned off. The bot says that it cannot answer this, and offers a person.</p>}
    {example && <p className="ui-field-hint">The customer reads about the berry they ask for. This is one of them.</p>}
    {detailFailure && <AdminNote kind="blocking-error" title="What customers read did not load." text="Try again." supportId={detailFailure.correlationId} action={<AdminButton size="small" onClick={onRetry}>Try again</AdminButton>} />}
    <Part title={question.fi ? <>In Finnish: <span lang="fi">{question.fi}</span></> : "In Finnish"}>{say("fi")}</Part>
    <Part title="In English">{say("en")}</Part>
    <Part title="Words that lead here">
      {key === "berry" ? <p>The name of a berry of the shop, without another question.</p> : <p>{knownWords.join(", ") || (words.length ? "" : "No words yet.")}</p>}
      {words.length > 0 && <p><strong>Added by staff:</strong> {words.join(", ")}</p>}
    </Part>
    <dl>
      <div><dt>Asked in 30 days</dt><dd>{answer.asked}</dd></div>
      <div><dt>Said that it helped</dt><dd>{helpedShare(answer)}{answer.helped + answer.notHelped > 0 && `, ${answer.helped} of ${answer.helped + answer.notHelped}`}</dd></div>
    </dl>
  </AdminListPreview>;
}
