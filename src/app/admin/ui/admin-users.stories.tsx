import type { Meta, StoryObj } from "@storybook/react";
import { defaultPermissionsForRole, resolveUserPermissions, type Role } from "@/lib/permissions";
import type { Actor, UserRow } from "../users/user-access";
import { AddUserDialog, FirstPasswordDialog, NameDialog, OldDifferencesDialog } from "../users/user-dialogs";
import { UsersWorkspace } from "../users/users-workspace";
import { adminFont } from "./admin-font";
import { AdminToastRegion } from "./admin-messages";
import "./admin-menu.css";

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const user = (id: string, displayName: string, role: Role, values: Partial<UserRow> = {}): UserRow => ({
  id, displayName, email: `${id}@example.com`, role, active: true, mustChangePassword: false, temporaryPasswordExpiresAt: null, lastSeenAt: ago(1),
  permissions: defaultPermissionsForRole(role), customOverrides: { granted: [], revoked: [] }, ...values,
});
const pekka = user("pekka", "Pekka Example", "STAFF", { ...resolveUserPermissions("STAFF", [{ permission: "orders.refund", granted: true }, { permission: "customers.write", granted: false }]) });
const suspended = { ...pekka, active: false };
const newcomer = user("kaisa", "Kaisa Example", "STAFF", { mustChangePassword: true, temporaryPasswordExpiresAt: ago(-1200), lastSeenAt: null });
const team = (open: UserRow = pekka) => [user("admin", "Shop Admin", "ADMIN"), user("maria", "Maria Example", "MANAGER", { lastSeenAt: ago(30) }), open, user("laura", "Laura Example", "CONTENT_CREATOR", { lastSeenAt: "2026-12-21T10:00:00.000Z" }), user("antti", "Antti Example", "STAFF", { active: false, lastSeenAt: "2026-11-02T10:00:00.000Z" })];

/** Answers the screen's requests, because Storybook has no server. */
function answerWith(users: UserRow[], fails = false) {
  return () => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const url = String(input);
      if (url.startsWith("/api/admin/users?")) return fails ? Response.json({ message: "No", correlationId: "story" }, { status: 500 }) : Response.json({ data: { items: users, total: users.length, counts: { all: users.length, active: users.filter(({ active }) => active).length, suspended: users.filter(({ active }) => !active).length } } });
      if (url.endsWith("/access")) return Response.json({ code: "PERMISSION_REVIEW_REQUIRED", message: "Review", detail: review }, { status: 409 });
      if (url.startsWith("/api/admin/users")) return Response.json({ data: { temporaryPassword: "Marja-0000" } });
      return original(input, init);
    };
    return () => { window.fetch = original; };
  };
}

const review = { fromRole: "STAFF" as const, rows: [{ id: "1", permission: "orders.refund", granted: true, updatedAt: "" }, { id: "2", permission: "customers.write", granted: false, updatedAt: "" }] };
const all = { canManage: true, canAssign: true, canResetPasswords: true, canReadPermissions: true, canReadAudit: true };
const actor = (id: string, role: Role): Actor => ({ id, role, permissions: defaultPermissionsForRole(role) });
const nothing = () => undefined;
const meta = {
  title: "Admin / Users", component: UsersWorkspace, // Storybook does not follow changes of the address, so the person is open from the start.
  parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/admin/users", query: { open: "pekka" } } } },
  args: { actor: actor("admin", "ADMIN"), permissions: all },
  beforeEach: answerWith(team()),
  decorators: [(Story) => <><div className={`admin-app ${adminFont.variable}`}><header className="ui-header-row"><div id="ui-header-actions" className="ui-header-actions" /></header><div className="ui-shell-content" style={{ margin: 0 }}><Story /></div></div><AdminToastRegion className={adminFont.variable} /></>],
} satisfies Meta<typeof UsersWorkspace>;
export default meta;
type Story = StoryObj<typeof meta>;
const open = (id: string) => ({ nextjs: { navigation: { query: { open: id } } } });
export const OnePerson: Story = {};
export const List: Story = { parameters: open("") };
export const Suspended: Story = { beforeEach: answerWith(team(suspended)) };
export const FirstPasswordWaiting: Story = { beforeEach: answerWith([newcomer, ...team()]), parameters: open("kaisa") };
export const FirstPasswordExpired: Story = { beforeEach: answerWith([{ ...newcomer, temporaryPasswordExpiresAt: ago(5) }]), parameters: open("kaisa") };
export const Yourself: Story = { parameters: open("admin") };
export const AnotherAdmin: Story = { args: { actor: actor("owner", "ADMIN") }, parameters: open("admin") };
export const ManagerLooksAtManager: Story = { args: { actor: actor("manager", "MANAGER") }, parameters: open("maria") };
export const ViewOnly: Story = { args: { actor: actor("viewer", "STAFF"), permissions: { canManage: false, canAssign: false, canResetPasswords: false, canReadPermissions: true, canReadAudit: false } } };
export const LoadFailed: Story = { beforeEach: answerWith([], true), parameters: open("") };
export const Add: Story = { render: () => <AddUserDialog actor={actor("admin", "ADMIN")} onClose={nothing} onCreated={nothing} /> };
export const AddByManager: Story = { render: () => <AddUserDialog actor={actor("manager", "MANAGER")} onClose={nothing} onCreated={nothing} /> };
export const Created: Story = { render: () => <FirstPasswordDialog created={{ displayName: "Kaisa Example", role: "STAFF", password: "Marja-0000" }} onClose={nothing} /> };
export const ChangeName: Story = { render: () => <NameDialog user={pekka} onClose={nothing} onSaved={nothing} /> };
export const OlderDifferences: Story = { render: () => <OldDifferencesDialog user={pekka} review={review} canConfirm busy={false} onClose={nothing} onConfirm={nothing} /> };
export const OlderDifferencesForManager: Story = { render: () => <OldDifferencesDialog user={pekka} review={review} canConfirm={false} busy={false} onClose={nothing} onConfirm={nothing} /> };
