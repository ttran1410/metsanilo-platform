"use client";

import { useRef, useState } from "react";
import { Copy } from "lucide-react";
import type { RolePermissionReview } from "@/domain/admin-user-actions";
import { validateEmail } from "@/lib/email";
import { permissionLabel, type Role } from "@/lib/permissions";
import { AdminRequestError } from "../shared/admin-response";
import { AdminButton, AdminField, AdminRadioCards } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { AdminDialog } from "../ui/primitives";
import { firstName, roleName, rolesToGive, type Actor, type UserRow } from "./user-access";
import { createUser, saveName, userFailure, type FirstPassword, type UserFailure } from "./user-requests";

const NAME_WRONG = "Write a name of at least 2 letters.";
const focusWrong = (fields: HTMLElement | null) => setTimeout(() => fields?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());

export function AddUserDialog({ actor, onClose, onCreated }: { actor: Actor; onClose: () => void; onCreated: (created: FirstPassword) => void }) {
  const fields = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState({ name: "", email: "", role: "STAFF" as Role });
  const [tried, setTried] = useState(false);
  const [taken, setTaken] = useState<{ email: string; by?: string } | null>(null);
  const [failure, setFailure] = useState<UserFailure | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (change: Partial<typeof draft>) => setDraft((current) => ({ ...current, ...change }));
  const email = validateEmail(draft.email);
  const nameError = tried && draft.name.trim().length < 2 ? NAME_WRONG : undefined;
  const emailError = taken?.email === draft.email ? `${taken.by ?? "Somebody"} already uses this email.` : tried && "error" in email ? "Write a whole address, such as name@example.com." : undefined;

  async function submit() {
    setTried(true);
    setFailure(null);
    if (draft.name.trim().length < 2 || "error" in email || taken?.email === draft.email) return void focusWrong(fields.current);
    setSaving(true);
    try {
      onCreated(await createUser({ displayName: draft.name.trim(), email: email.email, role: draft.role }));
    } catch (error) {
      setSaving(false);
      if (error instanceof AdminRequestError && error.code === "CONFLICT") {
        setTaken({ email: draft.email, by: (error.detail as { displayName?: string } | undefined)?.displayName });
        focusWrong(fields.current);
      } else setFailure(userFailure(error, "Account not created."));
    }
  }

  return <AdminDialog title="Add a user" busy={saving} onClose={onClose} onSubmit={() => void submit()} actions={<AdminButton type="submit" kind="main" saving={saving}>Create account</AdminButton>}>
    {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
    <div ref={fields} className="ui-user-form">
      <AdminField label="Name" error={nameError}>{(control) => <input {...control} autoComplete="off" maxLength={120} value={draft.name} onChange={(event) => set({ name: event.target.value })} />}</AdminField>
      <AdminField label="Email" error={emailError}>{(control) => <input {...control} type="email" autoComplete="off" value={draft.email} onChange={(event) => set({ email: event.target.value })} />}</AdminField>
    </div>
    <h3>What will they do?</h3>
    <AdminRadioCards label="What will they do?" value={draft.role} options={rolesToGive(actor)} onChange={(role) => set({ role })} />
  </AdminDialog>;
}

/** The one success that stays open: nobody can see the password again. */
export function FirstPasswordDialog({ created, onClose }: { created: FirstPassword; onClose: () => void }) {
  const field = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const name = firstName(created);
  const copy = () => navigator.clipboard.writeText(created.password).then(() => setCopied(true), () => field.current?.select());
  return <AdminDialog title={`${created.displayName} can sign in`} description={roleName(created.role)} cancelLabel={null} onClose={onClose} onSubmit={onClose} actions={<AdminButton type="submit" kind="main">I have saved it</AdminButton>}>
    <div className="ui-user-password">
      <AdminField label="First password">{(control) => <input {...control} ref={field} readOnly value={created.password} onFocus={(event) => event.target.select()} />}</AdminField>
      <AdminButton data-first-focus icon={<Copy aria-hidden="true" />} onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</AdminButton>
    </div>
    <AdminNote kind="blocking-warning" text={`You see this password only now. Give it to ${name} in person or by phone.`} />
    <p>It works for 24 hours. {name} chooses a new password at the first sign-in.</p>
  </AdminDialog>;
}

export function NameDialog({ user, onClose, onSaved }: { user: UserRow; onClose: () => void; onSaved: () => void }) {
  const fields = useRef<HTMLDivElement>(null);
  const [name, setName] = useState(user.displayName);
  const [tried, setTried] = useState(false);
  const [failure, setFailure] = useState<UserFailure | null>(null);
  const [saving, setSaving] = useState(false);
  const wrong = name.trim().length < 2;
  async function submit() {
    setTried(true);
    setFailure(null);
    if (wrong) return void focusWrong(fields.current);
    setSaving(true);
    try { await saveName(user.id, name.trim()); onSaved(); } catch (error) { setFailure(userFailure(error, "Not saved.")); setSaving(false); }
  }
  return <AdminDialog title="Change the name" description="The email stays the same. It is what the person signs in with." busy={saving} onClose={onClose} onSubmit={() => void submit()} actions={<AdminButton type="submit" kind="main" saving={saving}>Save</AdminButton>}>
    {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
    <div ref={fields}><AdminField label="Name" error={tried && wrong ? NAME_WRONG : undefined}>{(control) => <input {...control} autoComplete="off" maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />}</AdminField></div>
  </AdminDialog>;
}

/** Differences from before the shop kept a record of them. Only an admin can say that they are meant. */
export function OldDifferencesDialog({ user, review, canConfirm, busy, onClose, onConfirm }: { user: UserRow; review: RolePermissionReview; canConfirm: boolean; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  return <AdminDialog title="Check older differences first" description={`Nobody recorded why ${firstName(user)} differs from the role ${roleName(review.fromRole)} here.`} busy={busy} cancelLabel="Go back" onClose={onClose} onSubmit={() => { if (canConfirm) onConfirm(); }} actions={canConfirm && <AdminButton type="submit" kind="main" saving={busy}>Save anyway</AdminButton>}>
    <ul className="ui-user-differences">{review.rows.map(({ id, permission, granted }) => <li key={id}>{permissionLabel(permission)}<span>{granted ? "Added" : "Removed"}</span></li>)}</ul>
    {canConfirm ? <p>Saving keeps the permissions exactly as they are ticked in the list now.</p> : <AdminNote kind="blocking-warning" title="Only an admin can save this." text="Ask an admin to change the role." />}
  </AdminDialog>;
}
