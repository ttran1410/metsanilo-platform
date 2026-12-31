"use client";

import { Suspense, useEffect, useState, type ComponentType } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { chatWords } from "../../_shop/chat-words";
import { loadConversation, useConversation } from "../../_shop/use-conversation";
import { isChatOpen, loadingChat, openChat, takeHeadingFocus, useChatSetup, useChatState, type ChatSetup } from "../../_shop/chat-place";

type WindowProps = { setup: ChatSetup; open: boolean; focus: boolean };
/** Loaded with the first press, never with the page (#1200). */
let ChatWindow: ComponentType<WindowProps> | null = null;

/**
 * "Kysy meiltä": in the top menu on a computer, a bar at the bottom of a phone, and a line in the help box on the steps of
 * a reservation that have "Continue" or "Send", so it never covers them. Nothing where the chat is off.
 */
export function ChatButton({ place }: { place: "menu" | "bar" | "line" }) {
  const setup = useChatSetup();
  const { open, loading, failed } = useChatState();
  const { conversation: { unseen } } = useConversation();
  if (!setup) return null;
  const t = chatWords[setup.locale];
  const button = <button type="button" className={`sato-chat-${place}-button`} data-chat-opener aria-haspopup="dialog" aria-expanded={open} aria-controls={open && ChatWindow ? "sato-chat" : undefined} onClick={(event) => openChat(event.currentTarget)}>{open && loading ? t.opening : t.ask}{!open && unseen > 0 && <em>{t.unseen(unseen)}</em>}</button>;
  const status = <span role="status" className="sato-chat-failed">{failed ? t.couldNotOpen : ""}</span>;
  if (place === "bar") return <div className="sato-chat-bar">{button}{status}</div>;
  if (place === "line") return <p className="sato-chat-line">{button}{status}</p>;
  return <span className="sato-chat-menu">{button}{status}</span>;
}

/** Once on each page: loads the window when the chat is first opened, and keeps it while the customer moves between pages. */
export function ChatHost() {
  const setup = useChatSetup();
  const { open, focus } = useChatState();
  const [, loaded] = useState(0);

  useEffect(() => {
    if (!open || ChatWindow) return;
    loadingChat(true);
    import("./chat-window").then((module) => {
      ChatWindow = module.ChatWindow;
      loadingChat(false);
      loaded((count) => count + 1);
    }, () => loadingChat(false, true));
  }, [open]);

  // Once on each page, and only for somebody who wrote to staff: is there an answer (#1205)? The open window asks for itself.
  const wrote = setup?.wrote === true;
  useEffect(() => { if (wrote && !isChatOpen()) void loadConversation(); }, [wrote]);

  if (!setup) return null;
  return <>
    <Suspense fallback={null}><NewPage /></Suspense>
    {ChatWindow && <ChatWindow setup={setup} open={open} focus={focus} />}
  </>;
}

/** After a link in an answer, also one that changes only the query, such as "Reserve berries" on the reservation page. */
function NewPage() {
  const pathname = usePathname();
  const search = useSearchParams()?.toString();
  useEffect(takeHeadingFocus, [pathname, search]);
  return null;
}
