"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Keeps the person on this page while `unsaved` is true. A link to another page waits in `leavingTo` until the page asks
 * and calls `leave` or `stay`; for closing or reloading the tab the browser asks. Back to an earlier page is not held.
 */
export function useLeavingPage(unsaved: boolean) {
  const router = useRouter();
  const [leavingTo, setLeavingTo] = useState<string | null>(null);
  if (!unsaved && leavingTo !== null) setLeavingTo(null);
  useEffect(() => {
    if (!unsaved) return;
    const holdLink = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      const to = new URL(link.href);
      // The page itself follows a change of its own address, and the browser asks before another site.
      if (to.origin !== window.location.origin || to.pathname === window.location.pathname) return;
      // Next follows no link whose click was prevented. The link's own handler still runs, so its menu or search closes.
      event.preventDefault();
      // After that, because a closing search takes the focus back, and the question needs it.
      window.setTimeout(() => setLeavingTo(`${to.pathname}${to.search}${to.hash}`));
    };
    const holdTab = (event: BeforeUnloadEvent) => event.preventDefault();
    document.addEventListener("click", holdLink, true);
    window.addEventListener("beforeunload", holdTab);
    return () => { document.removeEventListener("click", holdLink, true); window.removeEventListener("beforeunload", holdTab); };
  }, [unsaved]);
  return { leavingTo, stay: () => setLeavingTo(null), leave: () => { if (leavingTo !== null) router.push(leavingTo); } };
}
