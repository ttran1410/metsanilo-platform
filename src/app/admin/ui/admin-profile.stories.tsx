import type { Meta, StoryObj } from "@storybook/react";
import { ChangePasswordForm } from "../change-password/form";
import { AdminNavigation } from "../navigation";
import { MyProfile } from "../profile/my-profile";
import { adminFont } from "./admin-font";
import { AdminToastRegion } from "./admin-messages";

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const mac = { id: "mac", userAgent: "Chrome on macOS", lastActivityAt: ago(0) };
const android = { id: "android", userAgent: "Chrome on Android", lastActivityAt: ago(35) };
const iphone = { id: "iphone", userAgent: "Safari on iOS", lastActivityAt: ago(50) };

/** Answers the page's requests, because Storybook has no server. */
function answerWith({ sessions = [mac, android], current = "mac", fails = false } = {}) {
  return () => {
    const original = window.fetch;
    let left = sessions;
    window.fetch = async (input, init) => {
      const url = String(input);
      if (url === "/api/auth/session" && init?.method === "DELETE") {
        const { sessionId } = JSON.parse(String(init.body));
        left = left.filter(({ id }) => id === current || (sessionId && id !== sessionId));
        return Response.json({ data: {} });
      }
      if (url === "/api/auth/session") return fails ? Response.json({ message: "No" }, { status: 500 }) : Response.json({ data: { currentSessionId: current, sessions: left } });
      if (url === "/api/admin/profile") return fails ? Response.json({ message: "No" }, { status: 500 }) : Response.json({ data: { displayName: JSON.parse(String(init?.body)).displayName } });
      if (url === "/api/admin/navigation-summary") return Response.json({ data: { triageCount: 0, unreadCount: 0 } });
      return original(input, init);
    };
    return () => { window.fetch = original; };
  };
}

const items = [{ id: "orders", label: "Orders", group: "Daily work", enabled: true }, { id: "manual-orders", label: "New order", enabled: true }, { id: "users", label: "Users", group: "Manage", enabled: true }];
const meta = {
  title: "Admin / My profile", component: MyProfile,
  parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/admin/profile" } } },
  args: { person: { displayName: "Shop Admin", email: "admin@example.com", role: "ADMIN" } },
  beforeEach: answerWith(),
  decorators: [(Story, { parameters }) => <><div className={`admin-app ${adminFont.variable}`}><AdminNavigation role="ADMIN" displayName="Shop Admin" items={items} title={parameters.title ?? "My profile"} back={parameters.back} /><div className="ui-shell-content"><Story /></div></div><AdminToastRegion className={adminFont.variable} /></>],
} satisfies Meta<typeof MyProfile>;
export default meta;
type Story = StoryObj<typeof meta>;

export const TwoDevices: Story = {};
export const OnPhone: Story = { beforeEach: answerWith({ current: "android" }) };
export const ThreeDevices: Story = { beforeEach: answerWith({ sessions: [mac, android, iphone] }) };
export const OneDevice: Story = { beforeEach: answerWith({ sessions: [mac] }) };
export const Staff: Story = { args: { person: { displayName: "Pekka Example", email: "pekka@example.com", role: "STAFF" } } };
export const Failing: Story = { beforeEach: answerWith({ fails: true }) };
export const ChangePassword: Story = {
  parameters: { title: "Change password", back: { href: "/admin/profile", label: "Back to my profile" } },
  render: () => <main className="ui-profile"><section className="ui-profile-card ui-profile-password"><ChangePasswordForm first={false} email="admin@example.com" next="/admin" /></section></main>,
};
