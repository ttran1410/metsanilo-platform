"use client";

import { usePathname } from "next/navigation";
import { CircleAlert } from "lucide-react";
import { AdminButton, AdminButtonLink } from "./ui/admin-controls";
import { adminFont } from "./ui/admin-font";
import { AdminListState } from "./ui/admin-list";
import { AdminCopySupportId } from "./ui/admin-messages";

/**
 * A page that failed on the server. Every page builds its own frame, so the menu failed with it. The digest is the ID that
 * the server log has for the error; the message is never shown.
 */
export default function AdminError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const start = usePathname() === "/admin";
  const { digest } = error;
  return (
    <div className={`admin-app ${adminFont.variable}`} data-theme="operations">
      <main className="ui-page-failed"><AdminListState icon={<CircleAlert aria-hidden="true" />} tone="blocked" title="This page did not load" text={digest ? `Nothing was lost or changed. Try again, or send the support ID ${digest} if it keeps failing.` : "Nothing was lost or changed. Try again."}>
        {!start && <AdminButtonLink href="/admin">Go to the start page</AdminButtonLink>}
        {digest && <AdminCopySupportId id={digest} />}
        <AdminButton kind="main" onClick={() => retry()}>Try again</AdminButton>
      </AdminListState></main>
    </div>
  );
}
