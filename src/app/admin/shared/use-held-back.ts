"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import { useRouter } from "next/navigation";

/**
 * Calls `onBack` instead of leaving when somebody goes Back in the browser while `held` is true. A browser cannot stop
 * Back, so the page adds one history entry for its own address. Back uses that one up, and the page adds it again.
 * The returned function leaves to the page before, or to `fallback` when there is none. A page that leaves in another way
 * while held uses `router.replace`, so the entry goes with it.
 */
export function useHeldBack(held: boolean, onBack: () => void, fallback: string) {
  const router = useRouter();
  const added = useRef(false);
  const leavingFrom = useRef("");
  const hold = () => {
    if (added.current) return;
    added.current = true;
    window.history.pushState(null, "", window.location.href);
  };
  const whenHeld = useEffectEvent(() => { if (held) hold(); });
  const wentBack = useEffectEvent(() => {
    if (leavingFrom.current) {
      // After a reload the page before can be this one again. Next answers the same event later and would drop a change made now.
      if (window.location.href === leavingFrom.current) window.setTimeout(() => router.replace(fallback));
      return;
    }
    // Without the entry the browser is really leaving.
    if (!added.current) return;
    added.current = false;
    if (!held) { window.history.back(); return; }
    // At once, so that a second Back does not leave before somebody answered.
    hold();
    onBack();
  });
  useEffect(() => { whenHeld(); }, [held]);
  useEffect(() => {
    const listener = () => wentBack();
    window.addEventListener("popstate", listener);
    return () => window.removeEventListener("popstate", listener);
  }, []);
  return () => {
    leavingFrom.current = window.location.href;
    // Two entries are this page and the one it added.
    if (window.history.length > 2) window.history.go(-2); else router.replace(fallback);
  };
}
