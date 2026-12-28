"use client";

import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";

export function SignOutButton() {
  const router = useRouter();
  async function signOut() {
    await fetch("/api/auth/better/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({}) });
    router.push("/admin/login");
  }
  return (
    <button type="button" onClick={() => void signOut()}>
      <LogOut aria-hidden="true" />Sign out
    </button>
  );
}
