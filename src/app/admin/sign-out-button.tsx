"use client";

import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { AdminButton } from "./ui/admin-controls";

/** An entry of the account menu, or with `standalone` a button of its own. */
export function SignOutButton({ standalone = false }: { standalone?: boolean }) {
  const router = useRouter();
  async function signOut() {
    await fetch("/api/auth/better/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({}) });
    router.push("/admin/login");
  }
  if (standalone) return <AdminButton onClick={() => void signOut()}>Sign out</AdminButton>;
  return (
    <button type="button" onClick={() => void signOut()}>
      <LogOut aria-hidden="true" />Sign out
    </button>
  );
}
