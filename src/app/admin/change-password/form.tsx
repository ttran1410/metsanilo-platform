"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { adminLoginPath } from "@/lib/safe-redirect";
import { PasswordField } from "../login/password-field";
import { signInEmail } from "../login/sign-in-email";
import { AdminRequestError, adminRequest } from "../shared/admin-response";
import { AdminButton, AdminButtonLink } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { PASSWORD_RULES } from "./password-rules";

type Problem = { title: string; text: string; signIn?: boolean };

/** One form for the first own password and for a later change. Every device is signed out afterwards. */
export function ChangePasswordForm({ first, email, next }: { /** The current password came from an admin. */ first: boolean; email: string; next: string }) {
  const router = useRouter();
  const currentRef = useRef<HTMLInputElement>(null);
  const newRef = useRef<HTMLInputElement>(null);
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [currentError, setCurrentError] = useState("");
  const [newError, setNewError] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  /** The last try had no usable answer, so the password may have changed. */
  const unsure = useRef(false);
  const ready = PASSWORD_RULES.every(({ isMet }) => isMet(password));
  const currentName = first ? "first password" : "current password";

  useEffect(() => { currentRef.current?.focus(); }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || !ready) return;
    setProblem(null);
    setNewError("");
    setCurrentError(current ? "" : `Write your ${currentName}.`);
    if (!current) { currentRef.current?.focus(); return; }
    setSaving(true);
    try {
      await adminRequest("/api/auth/change-password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ currentPassword: current, newPassword: password }) });
      signInEmail.set(email);
      router.push(`${adminLoginPath(next)}&changed=true`);
      return;
    } catch (error) {
      if (!(error instanceof AdminRequestError) || error.status >= 500) {
        unsure.current = true;
        setProblem({ title: "It is not known if the new password was saved.", text: "The shop did not answer. Trying again is safe." });
      }
      else if (error.fieldErrors?.currentPassword) {
        setCurrent("");
        setCurrentError(`This is not your ${currentName}.`);
        currentRef.current?.focus();
      } else if (error.fieldErrors?.newPassword) {
        setNewError(`This is your ${currentName}. Choose another one.`);
        newRef.current?.focus();
      } else if (error.status === 401) setProblem({ title: "You have been signed out.", text: unsure.current ? `Sign in with the new password. If it does not work, use your ${currentName}.` : `Your password did not change. Sign in again with your ${currentName}.`, signIn: true });
      else setProblem({ title: "Your password did not change.", text: error.message });
    }
    setSaving(false);
  }

  return (
    <form className="ui-change-password" noValidate onSubmit={(event) => void submit(event)}>
      {problem && <AdminNote kind="blocking-error" title={problem.title} text={problem.text} action={problem.signIn ? <AdminButtonLink size="small" href={adminLoginPath(next)}>Sign in again</AdminButtonLink> : undefined} />}
      {/* Tells a password manager whose password this is. */}
      <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
      <PasswordField ref={currentRef} label={first ? "First password" : "Current password"} name="currentPassword" autoComplete="current-password" value={current} error={currentError} onChange={(event) => { setCurrent(event.target.value); setCurrentError(""); }} />
      <PasswordField ref={newRef} label="New password" name="newPassword" autoComplete="new-password" aria-describedby="password-rules" value={password} error={newError} onChange={(event) => { setPassword(event.target.value); setNewError(""); }} />
      <ul id="password-rules" className="ui-password-rules" aria-live="polite">
        {PASSWORD_RULES.map(({ text, isMet }) => <li key={text} data-met={isMet(password) || undefined}><i aria-hidden="true"><Check /></i><span>{text}{isMet(password) && <span className="sr-only">, done</span>}</span></li>)}
      </ul>
      {!first && <p>You sign in again after this, on every device.</p>}
      <div className={first ? "contents" : "ui-profile-bar"}><AdminButton type="submit" kind="main" size={first ? "large" : "medium"} saving={saving} disabled={!ready}>{first ? "Save password" : "Change password"}</AdminButton></div>
    </form>
  );
}
