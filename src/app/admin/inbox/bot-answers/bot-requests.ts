import type { addAnswer, answerUnknownQuestion, AnswerFields, AnswerItem, getAnswer, listUnknownQuestions, tryQuestion } from "@/domain/chat/staff-answers";
import type { SettingsConflict } from "@/domain/settings-conflict";
import type { Locale } from "@/lib/format";
import { AdminRequestError, adminRequest } from "../../shared/admin-response";
import { conflictOf, conflictText } from "../../shared/conflict-text";

export type { AnswerFields, AnswerItem };
export type AnswerDetail = Awaited<ReturnType<typeof getAnswer>>;
export type MissedQuestion = Awaited<ReturnType<typeof listUnknownQuestions>>[number];
export type Tried = Awaited<ReturnType<typeof tryQuestion>>;
type Taught = Awaited<ReturnType<typeof answerUnknownQuestion>>;

const base = "/api/admin/chat";
export const ANSWERS_PATH = `${base}/topics`;
export const MISSED_PATH = `${base}/unknown-questions`;
export const answerPath = (key: string) => `${ANSWERS_PATH}/${encodeURIComponent(key)}`;
const send = <Answer>(path: string, method: string, body: unknown) => adminRequest<Answer>(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const loadAnswer = (key: string) => adminRequest<AnswerDetail>(answerPath(key), { cache: "no-store" });
export const createAnswer = (input: Parameters<typeof addAnswer>[2]) => send<AnswerDetail>(ANSWERS_PATH, "POST", input);
/** `original` takes staff's text away in both languages. */
export const saveAnswer = ({ key, version }: Pick<AnswerItem, "key" | "version">, change: AnswerFields | { original: true }) => send<AnswerDetail>(answerPath(key), "PATCH", { ...change, expectedVersion: version });
export const removeAnswer = ({ key, version }: Pick<AnswerItem, "key" | "version">) => send<unknown>(answerPath(key), "DELETE", { expectedVersion: version });
/** The question goes in the body, so it is in no web address. */
export const askBot = (question: string, locale: Locale) => send<Tried>(`${base}/try`, "POST", { question, locale });
export const teachBot = (id: string, key: string, words: string[]) => send<Taught>(`${MISSED_PATH}/${encodeURIComponent(id)}`, "POST", { action: "TEACH", key, words });
export const ignoreQuestion = (id: string) => send<Taught>(`${MISSED_PATH}/${encodeURIComponent(id)}`, "POST", { action: "IGNORE" });

export type BotFailure = { title: string; text: string; supportId?: string; code?: string; fields?: Record<string, string>; conflict?: SettingsConflict };
const FIELD_NAMES = { questionFi: "the Finnish question", questionEn: "the English question", answerFi: "the Finnish answer", answerEn: "the English answer", words: "the words", enabled: "whether the bot uses it" };

/** `title` says what did not happen, such as "Not saved.". The server words what is wrong with a field. */
export function botFailure(error: unknown, title: string): BotFailure {
  const supportId = error instanceof AdminRequestError ? error.correlationId : undefined;
  if (!(error instanceof AdminRequestError) || error.status >= 500 || !error.code) return { title: "We could not reach the shop.", text: "It is not known if the change was saved. Look at the answer before you try again.", supportId };
  const conflict = conflictOf(error);
  if (conflict) return { title, text: `${conflictText(conflict, FIELD_NAMES, "this answer")} Look at it again.`, code: error.code, conflict };
  const text = {
    NOT_FOUND: error.message === "Answer not found" ? "This answer was deleted." : error.message,
    IDEMPOTENCY_CONFLICT: "An earlier try saved this answer already. Close this and open it in the list.",
    FORBIDDEN: "You no longer have the right to do this. Ask an admin.",
    UNAUTHORIZED: "You are signed out. Sign in again.",
  }[error.code] ?? error.message;
  // One wrong word of many is named "words.3", and they share a field.
  const fields = error.fieldErrors && Object.fromEntries(Object.entries(error.fieldErrors).map(([name, wrong]) => [name.split(".")[0], wrong]));
  return { title, text, code: error.code, fields };
}
/** Who changed what since the dialog opened. */
export const whoChanged = (conflict: SettingsConflict) => conflictText(conflict, FIELD_NAMES, "this answer");
