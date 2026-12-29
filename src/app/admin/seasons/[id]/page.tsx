import { redirect } from "next/navigation";
import { adminContext } from "../../portal-auth";
import { seasonUrl } from "../season-url";

export const dynamic = "force-dynamic";

/** Links from before #954. The seasons page checks the permission. */
export default async function SeasonPage({ params }: { params: Promise<{ id: string }> }) {
  await adminContext();
  redirect(seasonUrl((await params).id));
}
