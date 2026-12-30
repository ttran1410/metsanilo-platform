import { notFound } from "next/navigation";
import { adminContext } from "../portal-auth";

export const dynamic = "force-dynamic";

/** Every admin address without a page of its own. Without this route Next shows the shop's 404. */
export default async function UnknownAdminPage() {
  await adminContext();
  notFound();
}
