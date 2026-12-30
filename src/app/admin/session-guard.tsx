"use client";

import { useId, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Info } from "lucide-react";
import { adminLoginPath } from "@/lib/safe-redirect";
import type { SessionExpiryReason } from "@/lib/session-lifecycle/types";
import { useSessionLifecycle } from "@/lib/session-lifecycle/use-session-lifecycle";
import { AdminButton } from "./ui/admin-controls";
import { useAdminDialogFocus } from "./ui/primitives";
import "./session-guard.css";

const minutes = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** Lies over everything else, also over an open dialog. */
function SessionDialog({ title, text, onEscape, ended = false, actions, children }: { title: string; text: ReactNode; onEscape?: () => void; ended?: boolean; actions: ReactNode; children?: ReactNode }) {
  const titleId = useId();
  const textId = useId();
  const dialogRef = useAdminDialogFocus<HTMLElement>(true, () => onEscape?.());
  return (
    <div className="ui-dialog-backdrop ui-session" data-ended={ended || undefined}>
      <section ref={dialogRef} className="admin-dialog ui-dialog" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={textId}>
        <div className="ui-dialog-body"><h2 id={titleId}>{title}</h2><p id={textId}>{text}</p>{children}</div>
        <div className="ui-dialog-actions">{actions}</div>
      </section>
    </div>
  );
}

/** Activity keeps somebody signed in, but nothing makes eight hours longer. Then the dialog only tells, and lets the person finish. */
export function SessionEndsSoon({ secondsLeft, atLimit, onStay, onClose, onSignOut }: { secondsLeft: number; atLimit: boolean; onStay: () => void; onClose: () => void; onSignOut: () => void }) {
  return (
    <SessionDialog
      title="You will be signed out soon"
      text={<>In <span className="ui-session-time">{minutes(secondsLeft)}</span>, {atLimit ? "because you signed in 8 hours ago. Save your work now, then sign in again." : "because nothing has happened here for a while."}</>}
      onEscape={atLimit ? onClose : onStay}
      actions={<>
        <AdminButton kind="quiet" onClick={onSignOut}>Sign out</AdminButton>
        {atLimit ? <AdminButton kind="main" data-first-focus onClick={onClose}>Finish my work</AdminButton> : <AdminButton kind="main" data-first-focus onClick={onStay}>Stay signed in</AdminButton>}
      </>}
    />
  );
}

type EndReason = Exclude<SessionExpiryReason, "signed_out">;
const REASONS: Record<EndReason, string> = {
  idle_timeout: "It happens after an hour without activity.",
  absolute_timeout: "It happens 8 hours after you sign in.",
  revoked: "You signed out in another window, your password or rights changed, or somebody ended your sign-in.",
};

/** It cannot be closed, and it hides the page: that can show customers, and nobody is signed in any more. */
export function SignedOut({ reason, onSignIn }: { reason: EndReason; onSignIn: () => void }) {
  return (
    <SessionDialog ended title="You have been signed out" text={REASONS[reason]} actions={<AdminButton kind="main" onClick={onSignIn}>Sign in again</AdminButton>}>
      <div className="ui-note ui-note-new"><Info aria-hidden="true" /><p>Sign in and you return to this page. Check it before you go on: what you had not saved may be gone.</p></div>
    </SessionDialog>
  );
}

export function SessionGuard() {
  const { state, extendSession, signOut } = useSessionLifecycle();
  const router = useRouter();
  const pathname = usePathname();
  const [told, setTold] = useState(false);
  const atLimit = state.expiryReason === "absolute_timeout";
  const endsSoon = !state.hasEnded && state.isWarningOpen && state.remainingSeconds !== null && !(atLimit && told);
  return <>
    <div className="sr-only" aria-live="polite" role="status">{state.announcement}</div>
    {endsSoon && <SessionEndsSoon secondsLeft={state.remainingSeconds!} atLimit={atLimit} onStay={() => void extendSession()} onClose={() => setTold(true)} onSignOut={() => void signOut()} />}
    {/* A button, because a page with unsaved changes holds every link to ask about them. */}
    {state.hasEnded && state.expiryReason !== "signed_out" && <SignedOut reason={state.expiryReason ?? "revoked"} onSignIn={() => router.push(adminLoginPath(`${pathname}${window.location.search}`))} />}
  </>;
}
