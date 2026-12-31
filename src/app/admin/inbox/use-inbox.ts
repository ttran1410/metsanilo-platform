"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { fetchAdminQuery, type AdminQueryFailure } from "../shared/admin-query-result";
import { checkAdminConnection, useLostConnection } from "../ui/admin-connection-bar";
import { updatesPath, type InboxAnswer, type InboxList, type OpenConversation } from "./inbox-requests";

const OPEN_MS = 5_000;
const LIST_MS = 15_000;
/** Longer than any normal answer: then the connection is checked. */
const ANSWER_MS = 20_000;

function subscribeToVisibility(listener: () => void) {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}
export const usePageVisible = () => useSyncExternalStore(subscribeToVisibility, () => !document.hidden, () => true);

type Loaded = {
  listQuery: string; list: InboxList; canReply: boolean; canManage: boolean; token: string;
  openId: string; /** Null when it is gone. */ conversation: OpenConversation | null | undefined;
};

/**
 * What the inbox shows, asked again every 5 seconds with a conversation open and every 15 on the list. The server answers
 * nothing more while nothing changed. It stops while the page is hidden or the connection is lost, and goes on at once
 * when it is back; it ends when the person is signed out or may no longer read the inbox.
 */
export function useInbox(listQuery: string, openId: string) {
  const visible = usePageVisible();
  const lost = useLostConnection() !== null;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<AdminQueryFailure | null>(null);
  const [ended, setEnded] = useState<"signed-out" | "forbidden" | null>(null);
  const [version, setVersion] = useState(0);
  const loadedRef = useRef(loaded);
  useEffect(() => { loadedRef.current = loaded; }, [loaded]);
  const asks = visible && !lost && !ended;

  useEffect(() => {
    if (!asks) return;
    let stopped = false;
    let timer: number | undefined;
    let request: AbortController;
    async function ask() {
      request = new AbortController();
      const slow = window.setTimeout(() => request.abort(), ANSWER_MS);
      const before = loadedRef.current;
      const same = before?.listQuery === listQuery && before.openId === openId;
      const result = await fetchAdminQuery<InboxAnswer>({ path: updatesPath(listQuery, openId, same ? before.token : undefined), scope: "inbox-updates", fallbackMessage: "The inbox did not load", signal: request.signal, readData: (data) => (data ?? null) as InboxAnswer | null })
        .catch((): AdminQueryFailure => ({ ok: false, status: 0, message: "The inbox did not load" }));
      window.clearTimeout(slow);
      if (stopped) return;
      if (result.ok) {
        setFailure(null);
        const answer = result.data;
        if (answer.changed) setLoaded({ listQuery, list: answer.list, canReply: answer.canReply, canManage: answer.canManage, token: answer.token, openId, conversation: answer.conversation });
      } else {
        setFailure(result);
        if (result.status === 401) { setEnded("signed-out"); return; }
        // Nothing of the customers may stay on the screen.
        if (result.status === 403) { setLoaded(null); setEnded("forbidden"); return; }
        if (result.status === 0) void checkAdminConnection();
      }
      timer = window.setTimeout(() => void ask(), openId ? OPEN_MS : LIST_MS);
    }
    void ask();
    return () => { stopped = true; window.clearTimeout(timer); request.abort(); };
  }, [asks, listQuery, openId, version]);

  const reload = useCallback(() => setVersion((current) => current + 1), []);
  const retry = useCallback(() => { setFailure(null); setEnded(null); reload(); }, [reload]);

  // The menu's number follows the list without waiting for its own turn.
  const waiting = loaded?.list.summary.needs_reply;
  const toldRef = useRef(waiting);
  useEffect(() => {
    if (waiting === undefined || waiting === toldRef.current) return;
    if (toldRef.current !== undefined) window.dispatchEvent(new Event("metsanilo:inbox-updated"));
    toldRef.current = waiting;
  }, [waiting]);

  const list = loaded?.listQuery === listQuery ? loaded.list : null;
  return {
    visible, lost, failure, forbidden: ended === "forbidden", reload, retry, list,
    /** The counts and who watches, also while another view is on its way. */
    latest: loaded?.list ?? null,
    canReply: loaded?.canReply ?? false,
    canManage: loaded?.canManage ?? false,
    /** Undefined while it loads. */
    conversation: openId && loaded?.openId === openId ? loaded.conversation : undefined,
  };
}
