"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { ChatAnswer, ChatStart, TopicKey } from "@/domain/chat";
import type { Locale } from "@/lib/format";
import type { ChatSetup } from "./chat-place";

/** What was said. An answer keeps the language it was asked in, also after the page changes language. */
export type ChatEntry =
  | { id: number; kind: "start"; start: ChatStart }
  | { id: number; kind: "me"; text: string }
  | { id: number; kind: "answer"; answer: ChatAnswer; locale: Locale; helped?: boolean };

/** Why nothing came: no answer at all, too many questions (429), the chat was turned off (`CHAT_OFF`), or anything else. */
export type ChatProblem = "offline" | "busy" | "off" | "other";

/** A question typed, or a button pressed: its label is what the customer said. */
export type ChatAsk = { question: string } | { topic: string; productId?: string; label: string };

/**
 * The conversation lives as long as the page's scripts: it stays when the customer moves to another page or language and
 * is gone after a reload. Nothing is stored in the browser, so the Cookies page stays true. Every page draws its own window,
 * so an answer that comes after a page change still reaches the window on the new page.
 */
type Memory = { entries: ChatEntry[]; typed: string; next: number; sending: boolean; problem?: { kind: ChatProblem; start?: boolean } };
const EMPTY: Memory = { entries: [], typed: "", next: 1, sending: false };
let memory = EMPTY;
const listeners = new Set<() => void>();
const set = (patch: Partial<Memory>) => { memory = { ...memory, ...patch }; listeners.forEach((listener) => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function forgetChatMemoryForTests() { memory = EMPTY; }

type Reply<T> = { ok: true; data: T } | { ok: false; problem: ChatProblem };

async function call<T>(url: string, init?: RequestInit): Promise<Reply<T>> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, headers: { "content-type": "application/json" }, cache: "no-store" });
  } catch {
    return { ok: false, problem: "offline" };
  }
  const body = await response.json().catch(() => null) as { data?: T; code?: string } | null;
  if (response.ok && body && "data" in body) return { ok: true, data: body.data as T };
  if (!body) return { ok: false, problem: "offline" };
  return { ok: false, problem: response.status === 429 ? "busy" : body.code === "CHAT_OFF" ? "off" : "other" };
}

/** The chat window's state and calls (#1200). The look draws it. */
export function useChat({ locale, preview }: ChatSetup) {
  const { entries, typed, problem, sending } = useSyncExternalStore(subscribe, () => memory, () => EMPTY);

  const startUrl = `/api/public/chat/start?locale=${locale}${preview ? "&preview=1" : ""}`;
  const showStart = useCallback((reply: Reply<ChatStart>) => {
    if (!reply.ok) return set({ problem: { kind: reply.problem, start: true } });
    // Only once, also when two windows asked at the same time.
    if (memory.entries.some((entry) => entry.kind === "start")) return set({ problem: undefined });
    set({ problem: undefined, entries: [{ id: memory.next, kind: "start", start: reply.data }, ...memory.entries], next: memory.next + 1 });
  }, []);

  useEffect(() => {
    if (memory.entries.some((entry) => entry.kind === "start")) return;
    let live = true;
    void call<ChatStart>(startUrl).then((reply) => { if (live) showStart(reply); });
    return () => { live = false; };
  }, [startUrl, showStart]);

  const setTyped = (text: string) => set({ typed: text });

  /** Sends a question. The customer's words and the answer appear together, so nothing is shown that was not sent. */
  async function ask(asked: ChatAsk) {
    if (memory.sending) return false;
    const question = "question" in asked ? asked.question.trim() : "";
    if ("question" in asked && !question) return false;
    set({ sending: true });
    const body = "question" in asked ? { locale, question } : { locale, topic: asked.topic, ...asked.productId ? { productId: asked.productId } : {} };
    const reply = await call<ChatAnswer>("/api/public/chat/questions", { method: "POST", body: JSON.stringify({ ...body, ...preview ? { preview: true } : {} }) });
    if (!reply.ok) {
      set({ sending: false, problem: { kind: reply.problem } });
      return false;
    }
    const said: ChatEntry[] = [
      { id: memory.next, kind: "me", text: "question" in asked ? question : asked.label },
      { id: memory.next + 1, kind: "answer", answer: reply.data, locale },
    ];
    // What the customer typed while waiting is the next question: keep it.
    const sent = "question" in asked && memory.typed.trim() === question;
    set({ sending: false, problem: undefined, entries: [...memory.entries, ...said], next: memory.next + 2, ...sent ? { typed: "" } : {} });
    return true;
  }

  /** "Did this help?" Only counted, so a failure says nothing. A preview of a look sends nothing (#1200). */
  function rate(id: number, helped: boolean) {
    const entry = memory.entries.find((item) => item.id === id);
    if (entry?.kind !== "answer" || entry.helped !== undefined) return;
    set({ entries: memory.entries.map((item) => item.id === id ? { ...entry, helped } : item) });
    if (preview || !entry.answer.topic) return;
    void call("/api/public/chat/feedback", { method: "POST", body: JSON.stringify({ locale: entry.locale, topic: entry.answer.topic satisfies TopicKey, helped }) });
  }

  return { entries, typed, setTyped, problem, sending, ask, rate, retryStart: () => void call<ChatStart>(startUrl).then(showStart) };
}
