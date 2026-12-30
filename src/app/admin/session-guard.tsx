"use client";

import { useId, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Info } from "lucide-react";
import { adminLoginPath } from "@/lib/safe-redirect";
import type { SessionExpiryReason, SignOutFailure } from "@/lib/session-lifecycle/types";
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
export function SessionEndsSoon({ secondsLeft, atLimit, signingOut = false, onStay, onClose, onSignOut }: { secondsLeft: number; atLimit: boolean; signingOut?: boolean; onStay: () => void; onClose: () => void; onSignOut: () => void }) {
  const goOn = () => { if (!signingOut) (atLimit ? onClose : onStay)(); };
  return (
    <SessionDialog
      title="You will be signed out soon"
      text={<>In <span className="ui-session-time">{minutes(secondsLeft)}</span>, {atLimit ? "because you signed in 8 hours ago. Save your work now, then sign in again." : "because nothing has happened here for a while."}</>}
      onEscape={goOn}
      actions={<>
        <AdminButton kind="quiet" aria-disabled={signingOut || undefined} aria-busy={signingOut || undefined} onClick={onSignOut}>{signingOut ? "Signing out…" : "Sign out"}</AdminButton>
        <AdminButton kind="main" data-first-focus aria-disabled={signingOut || undefined} onClick={goOn}>{atLimit ? "Finish my work" : "Stay signed in"}</AdminButton>
      </>}
    />
  );
}

const SIGN_OUT_FAILURES: Record<SignOutFailure, string> = {
  no_answer: "The shop did not answer, so it is not known if you were signed out.",
  refused: "The shop could not sign you out.",
};

export function MayBeSignedIn({ failure, signingOut = false, onClose, onRetry }: { failure: SignOutFailure; signingOut?: boolean; onClose: () => void; onRetry: () => void }) {
  return (
    <SessionDialog
      title="You may still be signed in"
      text={`${SIGN_OUT_FAILURES[failure]} Try again, and do not leave this device before the sign-in page opens.`}
      onEscape={onClose}
      actions={<>
        <AdminButton kind="quiet" aria-disabled={signingOut || undefined} onClick={onClose}>Not now</AdminButton>
        <AdminButton kind="main" data-first-focus aria-disabled={signingOut || undefined} aria-busy={signingOut || undefined} onClick={onRetry}>{signingOut ? "Signing out…" : "Try again"}</AdminButton>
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
  const { state, extendSession, signOut, dismissSignOutFailure } = useSessionLifecycle();
  const router = useRouter();
  const pathname = usePathname();
  const [told, setTold] = useState(false);
  const atLimit = state.expiryReason === "absolute_timeout";
  // Another window can give more time while this one signs out. The answer still has to be seen.
  const endsSoon = !state.hasEnded && !state.signOutFailure && (state.isWarningOpen || state.isSigningOut) && state.remainingSeconds !== null && !(atLimit && told);
  return <>
    <div className="sr-only" aria-live="polite" role="status">{state.announcement}</div>
    {endsSoon && <SessionEndsSoon secondsLeft={state.remainingSeconds!} atLimit={atLimit} signingOut={state.isSigningOut} onStay={() => void extendSession()} onClose={() => setTold(true)} onSignOut={() => void signOut()} />}
    {state.signOutFailure && <MayBeSignedIn failure={state.signOutFailure} signingOut={state.isSigningOut} onClose={dismissSignOutFailure} onRetry={() => void signOut()} />}
    {/* A button, because a page with unsaved changes holds every link to ask about them. */}
    {state.hasEnded && state.expiryReason !== "signed_out" && <SignedOut reason={state.expiryReason ?? "revoked"} onSignIn={() => router.push(adminLoginPath(`${pathname}${window.location.search}`))} />}
  </>;
}
