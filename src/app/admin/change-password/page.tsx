import { getSafeAdminRedirect } from "@/lib/safe-redirect";
import { AuthFrame } from "../login/auth-frame";
import { adminContext } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { ChangePasswordForm } from "./form";
import "../profile/profile.css";

export const dynamic = "force-dynamic";

/** With a first password this is the only page that opens; later it is a page of My profile. */
export default async function ChangePasswordPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { actor } = await adminContext({ firstPassword: true });
  const { next } = await searchParams;
  const form = <ChangePasswordForm first={actor.mustChangePassword} email={actor.email ?? ""} next={getSafeAdminRedirect(typeof next === "string" ? next : null)} />;
  if (actor.mustChangePassword) return <AuthFrame>
    <h1>Choose your password</h1>
    <p>{actor.displayName.trim().split(/\s+/)[0]}, your first password is temporary. Now choose your own.</p>
    {form}
  </AuthFrame>;
  return <AdminRouteFrame title="Change password" back={{ href: "/admin/profile", label: "Back to my profile" }}><main className="ui-profile"><section className="ui-profile-card ui-profile-password">{form}</section></main></AdminRouteFrame>;
}
