"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { VisitorConversation } from "@/domain/inbox/visitor";
import { callChat, type ChatProblem } from "./chat-call";
import type { Locale } from "@/lib/format";

/**
 * The customer's conversation with staff (#1205), kept as the bot's is (`use-chat.ts`): in the page's memory only. The key is
 * in a cookie that this code cannot read, so the server says whether there is one (`hasChatCookie`).
 */

export type ChatView = "assistant" | "form" | "messages";
export type FirstWords = { message: string; phone: string; name: string };
/** `closed`: nobody can write here now. `ended`: the key opens nothing any more. */
export type ConversationProblem = ChatProblem | "closed" | "ended" | "preview";
type Memory = {
  /** `unknown` until the server was asked. */
  status: "unknown" | "none" | "open";
  view: ChatView;
  /** The new view takes the focus once, after a press. */
  focus: boolean;
  conversation: VisitorConversation;
  /** The number typed in this visit, for "we call or text". */
  sentTo: string | null;
  typed: FirstWords;
  fieldErrors: Record<string, string>;
  draft: string;
  sending: boolean;
  problem?: ConversationProblem;
};
const NOTHING: VisitorConversation = { messages: [], unseen: 0, canWrite: true, late: false };
const EMPTY: Memory = { status: "unknown", view: "assistant", focus: false, conversation: NOTHING, sentTo: null, typed: { message: "", phone: "", name: "" }, fieldErrors: {}, draft: "", sending: false };
let memory = EMPTY;
const listeners = new Set<() => void>();
const set = (patch: Partial<Memory>) => { memory = { ...memory, ...patch }; listeners.forEach((listener) => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useConversation = () => useSyncExternalStore(subscribe, () => memory, () => EMPTY);

export function forgetConversationForTests() { memory = EMPTY; attempt = null; nextAttempt = null; asking = null; changes = 0; }

const URL = "/api/public/chat/conversation";
const random = (bytes: number) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");

export const showView = (view: ChatView) => set({ view, focus: true, problem: undefined });
export const tookViewFocus = () => set({ focus: false });
export const typeFirst = (patch: Partial<FirstWords>) => set({ typed: { ...memory.typed, ...patch }, fieldErrors: Object.fromEntries(Object.entries(memory.fieldErrors).filter(([field]) => !(field in patch))) });
export const typeDraft = (draft: string) => set({ draft });
export const refuseFirst = (fieldErrors: Record<string, string>) => set({ fieldErrors });
export const sayPreview = () => set({ problem: "preview" });

/** Something was sent or ended since, so an older answer about the conversation is out of date. */
let changes = 0;
let asking: Promise<void> | null = null;

/** The key opens nothing any more. What the customer was writing becomes the first message of a new conversation. */
function ended() {
  const { view, draft, typed } = memory;
  nextAttempt = null;
  set({ status: "none", conversation: NOTHING, sentTo: null, typed: { ...typed, message: draft || typed.message }, draft: "", ...view === "messages" && { view: "form", focus: true, problem: "ended" } });
}

/** Asks for the messages, once at a time. A failure says nothing: the next round asks again. */
export function loadConversation() {
  asking ??= (async () => {
    const before = changes;
    const reply = await callChat<VisitorConversation>(URL);
    if (before !== changes) return;
    // It opens on the messages the first time, and stays where the customer goes after that.
    if (reply.ok) set({ conversation: reply.data, ...memory.status !== "open" && { status: "open", ...memory.view === "assistant" && { view: "messages" } } });
    else if (reply.code === "CONVERSATION_ENDED") ended();
  })().finally(() => { asking = null; });
  return asking;
}

const refusal = ({ problem, code }: { problem: ChatProblem; code?: string }): ConversationProblem =>
  problem === "off" || code === "CONTACT_BLOCKED" || code === "CHANNEL_NOT_AVAILABLE" ? "closed" : problem;

/** The first message and its keys. The same words sent again after a lost answer use them again, so they are saved once. */
let attempt: { words: string; visitorKey: string; idempotencyKey: string } | null = null;

export async function sendFirst(trail: Array<{ question: string; topic: string | null }>, locale: Locale) {
  if (memory.sending) return;
  const { typed } = memory;
  const words = JSON.stringify(typed);
  if (attempt?.words !== words) attempt = { words, visitorKey: random(32), idempotencyKey: random(16) };
  const { visitorKey, idempotencyKey } = attempt;
  set({ sending: true, problem: undefined, fieldErrors: {} });
  const reply = await callChat<VisitorConversation>("/api/public/chat/conversations", { method: "POST", body: JSON.stringify({ visitorKey, idempotencyKey, ...typed, trail, locale }) });
  if (reply.ok) {
    changes++;
    // The cookie has the key now.
    attempt = null;
    return set({ sending: false, status: "open", view: "messages", focus: true, conversation: reply.data, sentTo: typed.phone, typed: { ...typed, message: "" } });
  }
  // Written in another tab meanwhile: the customer sees that conversation, with these words ready to send.
  if (reply.code === "CONVERSATION_OPEN") {
    attempt = null;
    set({ sending: false, status: "open", view: "messages", focus: true, draft: typed.message, typed: { ...typed, message: "" } });
    return loadConversation();
  }
  if (reply.code === "IDEMPOTENCY_CONFLICT") attempt = null;
  if (reply.fieldErrors) {
    const { mobile, phone, ...others } = reply.fieldErrors;
    return set({ sending: false, fieldErrors: { ...others, ...(mobile ?? phone) && { phone: mobile ?? phone } } });
  }
  set({ sending: false, problem: refusal(reply) });
}

let nextAttempt: { words: string; idempotencyKey: string } | null = null;

export async function sendNext(locale: Locale) {
  const words = memory.draft.trim();
  if (memory.sending || !words) return;
  if (nextAttempt?.words !== words) nextAttempt = { words, idempotencyKey: random(16) };
  set({ sending: true, problem: undefined });
  const reply = await callChat<VisitorConversation>(`${URL}/messages`, { method: "POST", body: JSON.stringify({ message: words, idempotencyKey: nextAttempt.idempotencyKey, locale }) });
  if (reply.ok) {
    changes++;
    nextAttempt = null;
    // What was typed while it was sent is the next message.
    return set({ sending: false, conversation: reply.data, ...memory.draft.trim() === words && { draft: "" } });
  }
  set({ sending: false });
  if (reply.code === "CONVERSATION_ENDED") return ended();
  if (reply.code === "IDEMPOTENCY_CONFLICT") nextAttempt = null;
  const problem = refusal(reply);
  set({ problem, ...problem === "closed" && { conversation: { ...memory.conversation, canWrite: false } } });
}

/** True when it ended. Everything about the person leaves the page's memory too. */
export async function endConversation() {
  if (memory.sending) return;
  set({ sending: true, problem: undefined });
  const reply = await callChat(URL, { method: "DELETE" });
  if (!reply.ok) return set({ sending: false, problem: reply.problem });
  changes++;
  nextAttempt = null;
  set({ ...EMPTY, status: "none", focus: true });
}

/** How long to wait before asking again: often at first, seldom when nothing has come for a while. */
const pause = (waitedMs: number) => waitedMs < 120_000 ? 5_000 : waitedMs < 600_000 ? 15_000 : 60_000;

const whenVisible = (listener: () => void) => { document.addEventListener("visibilitychange", listener); return () => document.removeEventListener("visibilitychange", listener); };
const usePageVisible = () => useSyncExternalStore(whenVisible, () => document.visibilityState !== "hidden", () => false);

/** Asks for answers while the window is open and the page is in front, and tells the shop which ones were shown. */
export function useAnswers({ open, known }: { open: boolean; /** The server saw the cookie. */ known: boolean }) {
  const { status, view, conversation } = useConversation();
  const visible = usePageVisible();
  const active = open && visible && (status === "open" || (status === "unknown" && known));
  const newest = conversation.messages.at(-1)?.id;

  useEffect(() => { if (active) void loadConversation(); }, [active]);
  // A new message from either side starts again from 5 seconds.
  useEffect(() => {
    if (!active) return;
    const since = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    let live = true;
    const wait = () => { timer = setTimeout(() => void loadConversation().then(() => { if (live) wait(); }), pause(Date.now() - since)); };
    wait();
    return () => { live = false; clearTimeout(timer); };
  }, [active, newest]);

  const shown = active && view === "messages" && conversation.unseen > 0 ? conversation.messages.findLast(({ from }) => from === "STAFF")?.id : undefined;
  useEffect(() => {
    if (!shown) return;
    void callChat(`${URL}/seen`, { method: "POST", body: JSON.stringify({ messageId: shown }) }).then((reply) => {
      if (reply.ok && memory.conversation.messages.findLast(({ from }) => from === "STAFF")?.id === shown) { changes++; set({ conversation: { ...memory.conversation, unseen: 0 } }); }
    });
  }, [shown]);
}
