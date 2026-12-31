"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { clearInboxDrafts } from "@/lib/browser-storage";
import { checkAdminConnection } from "./ui/admin-connection-bar";
import { AdminButton } from "./ui/admin-controls";
import { AdminDialog } from "./ui/primitives";

/** Why it is not certain that the person is signed out, or null when they are. */
async function requestSignOut() {
  try {
    const response = await fetch("/api/auth/better/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({}) });
    // 401: the session had already ended.
    return response.ok || response.status === 401 ? null : "The shop could not sign you out.";
  } catch {
    void checkAdminConnection();
    return "The shop did not answer, so it is not known if you were signed out.";
  }
}

/** An entry of the account menu, or with `button` a button of its own. */
export function SignOutButton({ button }: { button?: "second" | "quiet" }) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function signOut(clicked?: HTMLElement) {
    if (running) return;
    setRunning(true);
    const reason = await requestSignOut();
    // It stays busy until the sign-in page has taken its place.
    if (reason === null) { clearInboxDrafts(); router.push("/admin/login"); return; }
    setRunning(false);
    // The account menu would lie over the dialog. Closing it first also gives the focus back to its button.
    clicked?.closest<HTMLElement>("[popover]")?.hidePopover();
    setFailure(reason);
  }

  const label = running ? "Signing out…" : "Sign out";
  return <>
    {button
      ? <AdminButton kind={button} onClick={(event) => void signOut(event.currentTarget)}>{label}</AdminButton>
      : <button type="button" onClick={(event) => void signOut(event.currentTarget)}><LogOut aria-hidden="true" />{label}</button>}
    {/* In the page frame, because the phone menu lies under the header and the tabs. */}
    {failure && createPortal(
      <AdminDialog
        title="You may still be signed in"
        description={`${failure} Try again, and do not leave this device before the sign-in page opens.`}
        busy={running} cancelLabel="Not now" onClose={() => setFailure(null)} onSubmit={() => void signOut()}
        actions={<AdminButton type="submit" kind="main" data-first-focus>{running ? "Signing out…" : "Try again"}</AdminButton>}
      />, document.querySelector(".admin-app") ?? document.body)}
  </>;
}
