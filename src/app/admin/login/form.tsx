"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CircleCheck } from "lucide-react";
import { clearInboxDrafts } from "@/lib/browser-storage";
import { readAdminResponse } from "../shared/admin-response";
import { AdminButton, AdminField } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { PasswordField } from "./password-field";
import { signInEmail } from "./sign-in-email";

type Problem = { title: string; text: string };
// It does not say which of the two is wrong, so nobody can test who works here.
const WRONG: Problem = { title: "Email or password is wrong.", text: "Check both and try again." };
const NO_ANSWER: Problem = { title: "The shop did not answer.", text: "Check your connection and try again." };
const TOO_MANY: Problem = { title: "Too many tries.", text: "Wait a minute, then try again." };
const PROBLEMS: Record<string, Problem> = {
  INVALID_EMAIL_OR_PASSWORD: WRONG,
  INVALID_EMAIL: WRONG,
  ACCOUNT_SUSPENDED: { title: "Your account is suspended.", text: "Ask a shop admin to activate it." },
  PREVIEW_AUTH_DISABLED: { title: "Nobody can sign in to a preview.", text: "Use the shop's own address." },
};
const OTHER: Problem = { title: "You are not signed in.", text: "Try again, and ask a shop admin if it does not help." };

/** `next` is where the person wanted to go. The page has checked that it is a page of the admin. */
export function LoginForm({ next, passwordChanged = false }: { next: string; passwordChanged?: boolean }) {
  const router = useRouter();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const tooOldRef = useRef<HTMLHeadingElement>(null);
  const [email, setEmail] = useState(signInEmail.get);
  const [missing, setMissing] = useState<{ email?: string; password?: string }>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [tooOld, setTooOld] = useState(false);

  // The sign-in can end while the tab was closed or asleep, so nothing else removed them.
  useEffect(() => clearInboxDrafts(), []);
  useEffect(() => {
    if (tooOld) { tooOldRef.current?.focus(); return; }
    // Somebody may already be typing before the page is ready.
    if (document.activeElement === emailRef.current || document.activeElement === passwordRef.current) return;
    (emailRef.current?.value ? passwordRef : emailRef).current?.focus();
  }, [tooOld]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const emailField = emailRef.current; const passwordField = passwordRef.current;
    if (busy || !emailField || !passwordField) return;
    const typed = emailField.value.trim();
    setProblem(null);
    setMissing({ email: typed ? undefined : "Write your email.", password: passwordField.value ? undefined : "Write your password." });
    if (!typed || !passwordField.value) { (typed ? passwordField : emailField).focus(); return; }

    setBusy(true);
    setEmail(typed);
    let refused = NO_ANSWER;
    try {
      const response = await fetch("/api/auth/better/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: typed, password: passwordField.value, rememberMe: false }),
      });
      if (response.ok) {
        signInEmail.set("");
        router.push(next);
        return;
      }
      const { code = "" } = await readAdminResponse(response);
      if (code === "TEMPORARY_PASSWORD_EXPIRED") { setBusy(false); setTooOld(true); return; }
      refused = response.status === 429 ? TOO_MANY : PROBLEMS[code] ?? OTHER;
    } catch { /* Nothing came back. */ }
    setBusy(false);
    setProblem(refused);
    if (refused === WRONG) passwordField.value = "";
    passwordField.focus();
  }

  if (tooOld) return <>
    <h1 ref={tooOldRef} tabIndex={-1}>This first password is too old</h1>
    <p>It works for 24 hours.</p>
    <p>Ask a shop admin for a new one. It takes a minute.</p>
    <AdminButton size="large" onClick={() => setTooOld(false)}>Back to sign in</AdminButton>
  </>;

  return <>
    <h1>Sign in</h1>
    {problem && <AdminNote kind="blocking-error" title={problem.title} text={problem.text} />}
    {passwordChanged && !problem && <div className="ui-note ui-note-good" role="status"><CircleCheck aria-hidden="true" /><p><strong>Password saved.</strong> Sign in with the new one.</p></div>}
    {/* `post`, because a form sent before the page is ready would otherwise put the password in the address. */}
    <form method="post" noValidate onSubmit={(event) => void submit(event)}>
      <AdminField label="Email" error={missing.email}>{(control) => <input {...control} ref={emailRef} name="email" type="email" autoComplete="username" defaultValue={email} />}</AdminField>
      <PasswordField ref={passwordRef} label="Password" name="password" autoComplete="current-password" error={missing.password} wrong={problem === WRONG} />
      <AdminButton type="submit" kind="main" size="large" aria-disabled={busy || undefined}>{busy ? "Signing in…" : "Sign in"}</AdminButton>
    </form>
    {!passwordChanged && <details><summary>Forgot your password?</summary><p>Ask a shop admin for a new first password. You then choose your own.</p></details>}
  </>;
}
