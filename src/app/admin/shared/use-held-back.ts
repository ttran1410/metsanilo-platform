"use client";

import { useEffect, useEffectEvent, useRef } from "react";

/**
 * Calls `onBack` instead of leaving when somebody goes Back in the browser while `held` is true. A browser cannot stop
 * Back, so the page adds one history entry for its own address, and Back uses that one up. A page that stays adds it
 * again with `hold`, which `onBack` gets and the hook returns. A page that leaves by itself while held uses
 * `router.replace`, so the entry goes with it.
 */
export function useHeldBack(held: boolean, onBack: (hold: () => void) => void) {
  const added = useRef(false);
  const hold = () => {
    if (added.current) return;
    added.current = true;
    window.history.pushState(null, "", window.location.href);
  };
  const whenHeld = useEffectEvent(() => { if (held) hold(); });
  const wentBack = useEffectEvent(() => {
    // Without the entry the browser is really leaving.
    if (!added.current) return;
    added.current = false;
    if (held) onBack(hold); else window.history.back();
  });
  useEffect(() => { whenHeld(); }, [held]);
  useEffect(() => {
    const listener = () => wentBack();
    window.addEventListener("popstate", listener);
    return () => window.removeEventListener("popstate", listener);
  }, []);
  return hold;
}
