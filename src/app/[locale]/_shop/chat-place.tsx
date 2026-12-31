"use client";

import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import type { Locale } from "@/lib/format";

/**
 * Where the website chat can open (#1200), and whether it is open. Small on purpose: every page of a new look loads it,
 * and the window itself only after the first press (`_looks/<look>/chat-window.tsx`).
 */
export type ChatSetup = { locale: Locale; phone: string | null; email: string | null; /** Staff trying a look: the chat answers and saves nothing. */ preview: boolean; /** This browser has written to staff (#1205). */ wrote: boolean };

const Visitor = createContext({ preview: false, wrote: false });
const Place = createContext<ChatSetup | null>(null);

/** Put around a page by `showLook` for every visitor. While staff try a look, the chat shows also while it is off. */
export const ChatVisitor = ({ preview, wrote = false, children }: { preview: boolean; /** The browser has the chat's cookie; staff trying a look never use it. */ wrote?: boolean; children: ReactNode }) => <Visitor.Provider value={{ preview, wrote: wrote && !preview }}>{children}</Visitor.Provider>;

/** Put around a page by a look that has the chat. Without `on` and outside a preview there is no chat on it. */
export function ChatPlace({ on, locale, phone, email, children }: { on: boolean; locale: Locale; phone: string | null; email: string | null; children: ReactNode }) {
  const { preview, wrote } = useContext(Visitor);
  return <Place.Provider value={on || preview ? { locale, phone: phone || null, email: email || null, preview, wrote } : null}>{children}</Place.Provider>;
}

/** Null where the chat is not shown. */
export const useChatSetup = () => useContext(Place);

type ChatState = {
  open: boolean;
  /** The window takes the focus once, when it was opened by a press. */
  focus: boolean;
  /** The window's code is being loaded, or could not be. */
  loading: boolean;
  failed: boolean;
};
const CLOSED: ChatState = { open: false, focus: false, loading: false, failed: false };
let state = CLOSED;
/** The button that opened it, so the focus can go back there. */
let opener: HTMLElement | null = null;
const listeners = new Set<() => void>();
const set = (patch: Partial<ChatState>) => { state = { ...state, ...patch }; listeners.forEach((listener) => listener()); };

export const useChatState = () => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => state, () => CLOSED);

export const isChatOpen = () => state.open;

export function openChat(from: HTMLElement) {
  opener = from;
  headingNext = false;
  samePage = false;
  set({ open: true, focus: true, failed: false });
}

const shown = (element: HTMLElement | null) => !!element?.isConnected && element.getClientRects().length > 0;

/** `restore`: the focus goes back to the button that opened it, or another one that is shown. A link in the chat leaves it to the new page. */
export function closeChat({ restore = true } = {}) {
  if (!state.open) return;
  restoring = restore;
  set({ open: false, focus: false });
}
let restoring = false;

/** Called by the window once its dialog is closed: before that the page behind a full-screen chat cannot take the focus. */
export function restoreChatFocus() {
  // A link to the page the customer is on: nothing changes, so its heading takes the focus now.
  if (samePage) {
    samePage = false;
    return takeHeadingFocus();
  }
  if (!restoring) return;
  restoring = false;
  const back = shown(opener) ? opener : [...document.querySelectorAll<HTMLElement>("[data-chat-opener]")].find(shown);
  back?.focus();
}

/** A link in an answer: the chat closes, and the new page's heading takes the focus (`takeHeadingFocus`). */
let headingNext = false;
let samePage = false;
export function leaveChatForPage({ currentTarget }: { currentTarget: HTMLAnchorElement }) {
  const to = new URL(currentTarget.href, location.href);
  samePage = to.pathname + to.search === location.pathname + location.search;
  headingNext = true;
  closeChat({ restore: false });
}
export function takeHeadingFocus() {
  if (!headingNext) return;
  headingNext = false;
  const heading = document.querySelector<HTMLElement>("main h1");
  if (!heading) return;
  if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
  heading.focus();
}

export const tookFocus = () => set({ focus: false });
export const loadingChat = (loading: boolean, failed = false) => set(failed ? { loading, failed, open: false, focus: false } : { loading });

export function forgetChatForTests() { state = CLOSED; opener = null; headingNext = false; samePage = false; restoring = false; }
