"use client";

import { inviteUser, type InvitedUser } from "./user-admin-actions";
import type { Role } from "@/lib/permissions";

export function useUserOnboardingController({ setError, setBusy, onCreated }: { setError: (message: string) => void; setBusy: (busy: boolean) => void; onCreated: (result: InvitedUser) => void }) {
  async function submit(input: { displayName: string; email: string; role: Role }) {
    setBusy(true);
    try {
      const result = await inviteUser(input);
      if (!result.ok || !result.data) return setError(result.message ?? result.code ?? "Could not create user account.");
      onCreated(result.data);
    } catch {
      setError("An unexpected network error occurred.");
    } finally {
      setBusy(false);
    }
  }

  return { submit };
}
