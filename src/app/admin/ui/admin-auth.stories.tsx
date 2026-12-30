import type { Meta, StoryObj } from "@storybook/react";
import { ChangePasswordForm } from "../change-password/form";
import { AuthFrame } from "../login/auth-frame";
import { LoginForm } from "../login/form";
import { signInEmail } from "../login/sign-in-email";
import { MayBeSignedIn, SessionEndsSoon, SignedOut } from "../session-guard";
import { adminFont } from "./admin-font";

/** Every sign-in and password change gets this answer, because Storybook has no server. */
function answerWith(status: number, body: object, email = "maria@example.com") {
  return () => {
    const original = window.fetch;
    signInEmail.set(email);
    window.fetch = async (input, init) => String(input).startsWith("/api/auth/") ? Response.json(body, { status }) : original(input, init);
    return () => { window.fetch = original; signInEmail.set(""); };
  };
}
const nothing = () => undefined;
const meta = {
  title: "Admin / Sign in", component: LoginForm,
  parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/admin/login" } } },
  args: { next: "/admin" },
  beforeEach: answerWith(401, { code: "INVALID_EMAIL_OR_PASSWORD" }),
  render: (args) => <AuthFrame><LoginForm {...args} /></AuthFrame>,
} satisfies Meta<typeof LoginForm>;
export default meta;
type Story = StoryObj<typeof meta>;

export const SignIn: Story = {};
export const Empty: Story = { beforeEach: answerWith(401, { code: "INVALID_EMAIL_OR_PASSWORD" }, "") };
export const PasswordSaved: Story = { args: { passwordChanged: true }, beforeEach: answerWith(200, {}, "kaisa@example.com") };
export const Suspended: Story = { beforeEach: answerWith(401, { code: "ACCOUNT_SUSPENDED" }) };
export const FirstPasswordTooOld: Story = { beforeEach: answerWith(401, { code: "TEMPORARY_PASSWORD_EXPIRED" }) };
export const FirstPassword: Story = {
  beforeEach: answerWith(401, { code: "UNAUTHORIZED", fieldErrors: { currentPassword: "Wrong" } }),
  render: () => <AuthFrame><h1>Choose your password</h1><p>Kaisa, your first password is temporary. Now choose your own.</p><ChangePasswordForm first email="kaisa@example.com" next="/admin" /></AuthFrame>,
};

const behind = (dialog: React.ReactNode) => <div className={`admin-app ${adminFont.variable}`}><main style={{ padding: 40 }}><h1>Order MN-1024</h1><p>Aino Example, +358 40 000 0000, blueberry 5 L</p></main>{dialog}</div>;
export const SignedOutByTime: Story = { render: () => behind(<SignedOut reason="idle_timeout" onSignIn={nothing} />) };
export const SignedOutElsewhere: Story = { render: () => behind(<SignedOut reason="revoked" onSignIn={nothing} />) };
export const EndsSoon: Story = { render: () => behind(<SessionEndsSoon secondsLeft={272} atLimit={false} onStay={nothing} onClose={nothing} onSignOut={nothing} />) };
export const EndsSoonAtLimit: Story = { render: () => behind(<SessionEndsSoon secondsLeft={272} atLimit onStay={nothing} onClose={nothing} onSignOut={nothing} />) };
export const SignOutFailed: Story = { render: () => behind(<MayBeSignedIn failure="no_answer" onClose={nothing} onRetry={nothing} />) };
