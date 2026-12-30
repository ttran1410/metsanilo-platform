import { adminContext } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { MyProfile } from "./my-profile";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const { actor: { displayName, email, role } } = await adminContext();
  return <AdminRouteFrame title="My profile"><MyProfile person={{ displayName, email, role }} /></AdminRouteFrame>;
}
