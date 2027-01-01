"use client";

import { useMemo, useState } from "react";
import { FileQuestion, Plus } from "lucide-react";
import type { RolePermissionReview } from "@/domain/admin-user-actions";
import { permissionLabel } from "@/lib/permissions";
import { AdminConfirmDialog } from "../presentation";
import { AdminRequestError, supportIdOf } from "../shared/admin-response";
import { formatAdminQueryError } from "../shared/admin-query-result";
import { useAdminListAddress, useAdminListData, useOpenRecord } from "../shared/use-admin-list";
import { LeaveDialog } from "../shared/leave-dialog";
import { useListDraft } from "../shared/use-list-draft";
import { AdminButton, initials } from "../ui/admin-controls";
import { AdminHeaderActions } from "../ui/admin-header-actions";
import { AdminList, AdminListPreview, AdminListState, usePhone } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { AdminRowActionMenu } from "../ui/admin-row-action-menu";
import { USERS_ADDRESS, usersRequestPath, type UserView } from "./url-state";
import { accessChanges, firstName, lastSeen, rebaseAccess, roleName, ROLES, rolesToGive, type AccessDraft, type Actor, type UserPermissions, type UserRow } from "./user-access";
import { AddUserDialog, FirstPasswordDialog, NameDialog, OldDifferencesDialog } from "./user-dialogs";
import { stepsFor, SuspendedBadge, UserPanel, type UserStep } from "./user-panel";
import { giveFirstPassword, loadUser, saveAccess, setActive, signOutEverywhere, userFailure, userOf, userPath, type FirstPassword, type UserDetail, type UserFailure } from "./user-requests";
import "./users.css";

/** The counts cover the whole shop, not the search. */
type UsersPage = { items: UserRow[]; total: number; counts: Record<UserView, number> };
const VIEW_LABELS: Record<UserView, string> = { all: "All", active: "Active", suspended: "Suspended" };

export function UsersWorkspace({ actor, permissions }: { actor: Actor; permissions: UserPermissions }) {
  const [latest, change] = useAdminListAddress(USERS_ADDRESS);
  const { address, draft, onDraft, drop, question } = useListDraft<AccessDraft, typeof latest>(latest, change);
  const phone = usePhone();
  const list = useAdminListData<UsersPage>(usersRequestPath(address), "users-list", "Users");
  const row = list.data?.items.find(({ id }) => id === address.open);
  // A link can name somebody on another page, and a change can move the open person out of the view.
  const detail = useAdminListData<UserDetail>(address.open && list.data && !row ? userPath(address.open) : null, "user-detail", "The user");
  const detailUser = useMemo(() => detail.data && userOf(detail.data), [detail.data]);
  const user = useOpenRecord(row ?? detailUser, address.open, detail.failure !== null);

  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<FirstPassword | null>(null);
  const [step, setStep] = useState<{ id: UserStep; user: UserRow } | null>(null);
  const [review, setReview] = useState<RolePermissionReview | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ id: string; reason: UserFailure } | null>(null);

  const reload = () => { list.reload(); detail.reload(); };
  const close = () => change({ open: "" });

  function finish(done?: string) {
    setStep(null);
    setFailure(null);
    reload();
    if (done) showAdminToast(done);
  }

  /** A refusal shows in the panel, so the person opens there. */
  async function run(target: UserRow, title: string, action: () => Promise<string | void>) {
    setBusy(true);
    setFailure(null);
    try { finish(await action() ?? undefined); } catch (error) {
      setStep(null);
      setFailure({ id: target.id, reason: userFailure(error, title) });
      if (address.open !== target.id) change({ open: target.id });
    }
    setBusy(false);
  }

  function begin(id: UserStep, target: UserRow) {
    if (id === "activate") void run(target, "Not activated.", async () => { await setActive(target.id, true); return `${target.displayName} can sign in again`; });
    else setStep({ id, user: target });
  }

  /** True when it was saved. */
  async function save(confirmed?: RolePermissionReview) {
    if (!user || !draft) return false;
    let saved = false;
    setBusy(true);
    setFailure(null);
    try {
      await saveAccess(draft, permissions.canAssign, confirmed);
      setReview(null);
      drop();
      saved = true;
      finish(user.active ? `Saved. ${firstName(user)} signs in again to use it` : "Saved");
    } catch (error) {
      const code = error instanceof AdminRequestError ? error.code : undefined;
      if (code === "PERMISSION_REVIEW_REQUIRED") setReview((error as AdminRequestError).detail as RolePermissionReview);
      else {
        setReview(null);
        const now = code === "STALE_VERSION" ? await loadUser(user.id).catch(() => null) : null;
        if (now) {
          onDraft(rebaseAccess(draft, now));
          reload();
        }
        setFailure({ id: user.id, reason: now ? { title: "Not saved yet.", text: "Somebody else changed this person. Their changes are shown now, and yours are kept. Check them and save again.", supportId: supportIdOf(error) } : userFailure(error, "Not saved.") });
      }
    }
    setBusy(false);
    return saved;
  }

  const counts = list.latest?.counts;
  const viewOnly = !permissions.canManage && !permissions.canAssign && !permissions.canResetPasswords;
  const missing = detail.failure?.code === "NOT_FOUND";
  return (
    <main className="contents">
      {permissions.canManage && rolesToGive(actor).length > 0 && <AdminHeaderActions><AdminButton kind="main" className="ui-header-new" icon={<Plus aria-hidden="true" />} onClick={() => setAdding(true)}>{phone ? <span>New<span> user</span></span> : <span>Add user</span>}</AdminButton></AdminHeaderActions>}
      <AdminList
        one="user"
        many="users"
        views={USERS_ADDRESS.views.map((id) => ({ id, label: VIEW_LABELS[id], count: counts?.[id] }))}
        view={address.view}
        search={{ label: "Name or email", value: latest.q }}
        filters={[{ name: "role", label: "Role", value: address.filters.role, options: ROLES.map(({ value, label }) => ({ value, label })) }]}
        rows={list.data?.items ?? null}
        total={list.data?.total ?? 0}
        page={address.page}
        pageSize={address.pageSize}
        failure={list.failure}
        onRetry={list.retry}
        onChange={change}
        rowId={({ id }) => id}
        columns={[
          { id: "user", label: "User", width: "36%", cell: (item) => <><strong>{item.displayName}</strong><small>{item.email ?? "No email"}</small></> },
          { id: "role", label: "Role", width: "20%", cell: (item) => roleName(item.role) },
          { id: "state", label: "State", width: "20%", cell: (item) => item.active ? <span className="ui-user-quiet">Active</span> : <SuspendedBadge /> },
          { id: "seen", label: "Last seen", cell: (item) => lastSeen(item) },
          { id: "more", label: "", width: "52px", align: "right", cell: (item) => { const steps = stepsFor(actor, item, permissions); return steps.length > 0 && <AdminRowActionMenu compact="row" label={`More actions for ${item.displayName}`} items={steps.map(({ id, label, danger }) => ({ id, label, danger, onClick: () => begin(id, item) }))} />; } },
        ]}
        phoneRow={(item) => <span className="ui-user-phone-row">
          <span className="ui-account-initials" aria-hidden="true">{initials(item.displayName)}</span>
          <span><strong>{item.displayName}</strong><small>{roleName(item.role)}</small></span>
          {item.active ? <small>Active</small> : <SuspendedBadge />}
        </span>}
        empty={address.view === "suspended"
          ? { title: "Nobody is suspended", text: "Suspend a person who no longer works here. Their orders and history stay." }
          : { title: "No users yet", text: "Everybody who works in the shop needs an own account." }}
        notice={viewOnly && <AdminNote kind="information" id="users-view-only" title="You can look, but not change users." text={`Ask an admin for the permission “${permissionLabel("shop_users.manage")}”.`} />}
        openId={address.open}
        preview={address.open && (user
          ? <UserPanel key={user.id} user={user} actor={actor} permissions={permissions} draft={draft} busy={busy} failure={failure?.id === user.id ? failure.reason : null} onDraft={onDraft} onSave={() => void save()} onStep={(id) => begin(id, user)} onClose={close} />
          : detail.failure && <AdminListPreview id={address.open} title="User" onClose={close}>
            <AdminListState icon={<FileQuestion aria-hidden="true" />} title={missing ? "This user does not exist" : "The user did not load"} text={missing ? "The link may be old." : formatAdminQueryError(detail.failure, "The user did not load")}>{missing ? <AdminButton onClick={close}>Back to users</AdminButton> : <AdminButton kind="main" onClick={detail.retry}>Try again</AdminButton>}</AdminListState>
          </AdminListPreview>)}
      />

      {/* Not over the question about older differences, which a save can bring up. */}
      {question && draft && !review && <LeaveDialog changes={accessChanges(draft)} saving={busy} onStay={question.onStay} onLeave={question.onDiscard} onSave={() => void save().then((saved) => { if (saved) question.onDiscard(); else question.onStay(); })} />}
      {adding && <AddUserDialog actor={actor} onClose={() => setAdding(false)} onCreated={(password) => { setAdding(false); setCreated(password); finish(); }} />}
      {created && <FirstPasswordDialog created={created} onClose={() => setCreated(null)} />}
      {step?.id === "name" && <NameDialog user={step.user} onClose={() => setStep(null)} onSaved={() => finish("Name saved")} />}
      {step?.id === "password" && <AdminConfirmDialog open title={`Give ${step.user.displayName} a new first password?`} description="The password they have now stops working, and they are signed out everywhere." confirmLabel="Make a password" onCancel={() => setStep(null)} onConfirm={() => run(step.user, "No new password.", async () => setCreated(await giveFirstPassword(step.user)))} />}
      {step?.id === "signOut" && <AdminConfirmDialog open title={`Sign ${step.user.displayName} out everywhere?`} description={`${firstName(step.user)} has to sign in again on every phone and computer. Work that is not saved is lost.`} confirmLabel="Sign out" onCancel={() => setStep(null)} onConfirm={() => run(step.user, "Not signed out.", async () => { await signOutEverywhere(step.user.id); return `${step.user.displayName} is signed out everywhere`; })} />}
      {step?.id === "suspend" && <AdminConfirmDialog open title={`Suspend ${step.user.displayName}?`} description={`${firstName(step.user)} is signed out everywhere and cannot sign in. Orders and audit entries keep the name.`} confirmLabel="Suspend account" cancelLabel="Keep active" destructive onCancel={() => setStep(null)} onConfirm={() => run(step.user, "Not suspended.", async () => { await setActive(step.user.id, false); return `${step.user.displayName} is suspended`; })}><p>You can activate the account again.</p></AdminConfirmDialog>}
      {review && user && <OldDifferencesDialog user={user} review={review} canConfirm={actor.role === "ADMIN"} busy={busy} onClose={() => setReview(null)} onConfirm={() => void save(review)} />}
    </main>
  );
}
