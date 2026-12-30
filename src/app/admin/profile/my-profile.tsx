"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, CircleCheck, Info, KeyRound, Laptop, LogOut, Smartphone, Tablet } from "lucide-react";
import type { Role } from "@/domain/access";
import { dateKeyInTimezone } from "@/lib/format";
import { orderMoment } from "../orders/list/order-presentation";
import { shopToday, SHOP_TIMEZONE } from "../orders/list/orders-url-state";
import { AdminRequestError, adminRequest } from "../shared/admin-response";
import { LeaveDialog } from "../shared/leave-dialog";
import { useHeldBack } from "../shared/use-held-back";
import { useLeavingPage } from "../shared/use-leaving-page";
import { SignOutButton } from "../sign-out-button";
import { AdminBadge, AdminButton, AdminButtonLink, AdminField, AdminIconButton } from "../ui/admin-controls";
import { AdminHeaderActions, AdminHeaderBack } from "../ui/admin-header-actions";
import { usePhone } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { AdminConfirmDialog } from "../ui/primitives";
import { roleName } from "../users/user-access";
import { deviceOf, type SignIn } from "./devices";
import "./profile.css";

type Problem = { title: string; text: string };
const FORM = "profile-form";
const ICONS = { computer: Laptop, phone: Smartphone, tablet: Tablet };
const lastActive = (at: string) => `Last active ${dateKeyInTimezone(SHOP_TIMEZONE, at) === shopToday() ? "today, " : ""}${orderMoment(at)}`;

export function MyProfile({ person }: { person: { displayName: string; email: string | null; role: Role } }) {
  const router = useRouter();
  const phone = usePhone();
  const nameRef = useRef<HTMLInputElement>(null);
  const [saved, setSaved] = useState(person.displayName);
  const [name, setName] = useState(person.displayName);
  const [nameError, setNameError] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = name.trim() !== saved;

  const [left, setLeft] = useState(false);
  const { leavingTo, stay: stayFromLink } = useLeavingPage(dirty && !left);
  const [leavingBack, setLeavingBack] = useState(false);
  const leaveBack = useHeldBack(dirty, () => setLeavingBack(true), "/admin");
  const stay = () => { stayFromLink(); setLeavingBack(false); };
  function leave() {
    setLeft(true);
    stay();
    if (leavingTo !== null) router.replace(leavingTo); else leaveBack();
  }

  /** True when nothing is left to save. */
  async function save() {
    const typed = name.trim();
    if (saving) return false;
    setProblem(null);
    setNameError(typed.length < 2 ? "Write at least 2 letters." : "");
    if (typed.length < 2) { nameRef.current?.focus(); return false; }
    setSaving(true);
    try {
      const { displayName } = await adminRequest<{ displayName: string }>("/api/admin/profile", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: typed }) });
      setSaved(displayName);
      setName((now) => now.trim() === typed ? displayName : now);
      showAdminToast("Name saved");
      // The left menu shows the name too.
      router.refresh();
      return true;
    } catch (error) {
      setProblem(error instanceof AdminRequestError && error.status < 500 ? { title: "Your name was not saved.", text: error.message } : { title: "It is not known if your name was saved.", text: "The shop did not answer. Trying again is safe." });
      return false;
    } finally {
      setSaving(false);
    }
  }

  // In the header it takes the place of New order.
  const saveButton = <AdminButton className={phone ? undefined : "ui-header-new"} type="submit" form={FORM} kind="main" saving={saving} aria-disabled={!dirty}>Save changes</AdminButton>;
  const changePassword = <AdminButtonLink href="/admin/change-password" icon={<KeyRound aria-hidden="true" />}>Change password</AdminButtonLink>;

  return <>
    {phone
      ? <AdminHeaderBack><AdminIconButton kind="quiet" label="Back" icon={<ChevronLeft aria-hidden="true" />} onClick={() => { if (window.history.length > 1) router.back(); else router.push("/admin"); }} /></AdminHeaderBack>
      : <AdminHeaderActions>{saveButton}</AdminHeaderActions>}
    <main className="ui-profile">
      {problem && <div className="ui-profile-wide"><AdminNote kind="blocking-error" title={problem.title} text={problem.text} /></div>}
      <section className="ui-profile-card" aria-label="You">
        {!phone && <h2>You</h2>}
        <form id={FORM} noValidate onSubmit={(event: FormEvent) => { event.preventDefault(); if (dirty) void save(); }}>
          <AdminField label="Name" error={nameError} hint={phone ? undefined : "Shown in the audit log and on notes."}>{(control) => <input {...control} ref={nameRef} name="displayName" autoComplete="name" maxLength={120} value={name} onChange={(event) => { setName(event.target.value); setNameError(""); }} />}</AdminField>
        </form>
        <dl>
          <div><dt>Email</dt><dd>{person.email ?? "None"}</dd></div>
          <div><dt>Role</dt><dd>{roleName(person.role)}</dd></div>
        </dl>
        {!phone && <p className="ui-profile-quiet">{person.role === "ADMIN" ? "Another admin" : "An admin"} can change your email and role in Users.</p>}
      </section>
      {!phone && <section className="ui-profile-card" aria-label="Password"><h2>Password</h2><p>After the change you sign in again.</p>{changePassword}</section>}
      <SignedInDevices phone={phone} />
      {phone && <>
        {changePassword}
        <SignOutButton button="quiet" />
        <div className="ui-profile-bar">{saveButton}</div>
      </>}
    </main>
    {dirty && (leavingBack || leavingTo !== null) && <LeaveDialog changes={[{ label: "Name", value: name }]} saving={saving} onStay={stay} onLeave={leave} onSave={() => void save().then((done) => { if (done) leave(); else stay(); })} />}
  </>;
}

/** Where this person is signed in. This device cannot be ended here: that is Sign out. */
function SignedInDevices({ phone }: { phone: boolean }) {
  const [signIns, setSignIns] = useState<{ current: string | null; all: SignIn[] } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [asking, setAsking] = useState<SignIn | "all" | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const load = useCallback(() => adminRequest<{ currentSessionId: string | null; sessions: SignIn[] }>("/api/auth/session", { cache: "no-store" }).then(
    ({ currentSessionId, sessions }) => { setSignIns({ current: currentSessionId, all: sessions }); setLoadFailed(false); },
    () => setLoadFailed(true),
  ), []);
  useEffect(() => { void load(); }, [load]);
  // The button that asked goes away with the device.
  const ended = useRef(false);
  useEffect(() => {
    if (asking || !ended.current) return;
    ended.current = false;
    if (document.activeElement === document.body) cardRef.current?.focus();
  }, [asking]);

  const here = signIns?.all.find(({ id }) => id === signIns.current);
  const others = signIns?.all.filter(({ id }) => id !== signIns.current) ?? [];
  const only = others.length === 1 ? others[0] : null;

  async function signOut(target: SignIn | "all") {
    const device = target === "all" ? "other devices" : deviceOf(target.userAgent).name;
    const [is, was] = target === "all" ? ["are", "were"] : ["is", "was"];
    setProblem(null);
    try {
      await adminRequest("/api/auth/session", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify(target === "all" ? { scope: "others" } : { scope: "single", sessionId: target.id }) });
      showAdminToast(`The ${device} ${is} signed out`);
    } catch (error) {
      if (error instanceof AdminRequestError && error.code === "NOT_FOUND") showAdminToast(`The ${device} ${was} signed out already`);
      else setProblem({ title: `It is not known if the ${device} ${was} signed out.`, text: "The list shows who is signed in now. Trying again is safe." });
    }
    await load();
    ended.current = true;
    setAsking(null);
  }

  const askAbout = (target: SignIn | "all", label: string, size?: "small") => <AdminButton size={size} icon={size ? undefined : <LogOut aria-hidden="true" />} aria-label={size && target !== "all" ? `Sign out the ${deviceOf(target.userAgent).name}, ${lastActive(target.lastActivityAt).toLowerCase()}` : undefined} onClick={() => setAsking(target)}>{label}</AdminButton>;
  const endOthers = only ? askAbout(only, phone ? `Sign out the ${deviceOf(only.userAgent).name}` : "Sign out the other device") : others.length > 1 && askAbout("all", "Sign out all other devices");

  return (
    <section ref={cardRef} tabIndex={-1} className="ui-profile-card ui-profile-wide ui-profile-devices" aria-label="Where you are signed in">
      <header>
        <div><h2>Where you are signed in</h2>{!phone && <p className="ui-profile-quiet">You are signed out after 1 hour without activity, and always after 8 hours.</p>}</div>
        {!phone && endOthers}
      </header>
      {problem && <AdminNote kind="partial-failure" title={problem.title} text={problem.text} onClose={() => setProblem(null)} />}
      {signIns ? <ul>{[...here ? [here] : [], ...others].map((signIn) => {
        const { label, kind } = deviceOf(signIn.userAgent);
        const Icon = ICONS[kind];
        const isHere = signIn === here;
        return <li key={signIn.id}>
          <Icon aria-hidden="true" />
          <span><strong>{label}</strong><small>{!isHere ? lastActive(signIn.lastActivityAt) : phone ? "This device" : "Active now"}</small></span>
          {isHere ? !phone && <AdminBadge tone="good" icon={<CircleCheck aria-hidden="true" />}>This device</AdminBadge> : !only && askAbout(signIn, "Sign out", "small")}
        </li>;
      })}</ul> : loadFailed
        ? <p className="ui-profile-failed" role="alert">Your devices did not load.<AdminButton size="small" onClick={() => { setLoadFailed(false); void load(); }}>Try again</AdminButton></p>
        : <div className="ui-profile-loading" role="status"><span className="sr-only">Loading your devices</span><i /></div>}
      {phone && endOthers}
      {asking && <AdminConfirmDialog
        open
        title={asking === "all" ? `Sign out ${others.length} other devices?` : phone || !only ? `Sign out the ${deviceOf(asking.userAgent).name}?` : "Sign out the other device?"}
        description={asking === "all" ? others.map(({ userAgent }) => deviceOf(userAgent).label).join("; ") : `${deviceOf(asking.userAgent).label}. ${lastActive(asking.lastActivityAt)}.`}
        confirmLabel={asking === "all" ? "Sign them out" : "Sign it out"}
        onCancel={() => setAsking(null)}
        onConfirm={() => signOut(asking)}
      ><div className="ui-note ui-note-new"><Info aria-hidden="true" /><p>This {here ? deviceOf(here.userAgent).kind : "device"} stays signed in.</p></div></AdminConfirmDialog>}
    </section>
  );
}
