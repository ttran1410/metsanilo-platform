"use client";

import { useState, type FormEvent } from "react";
import type { Role } from "@/lib/permissions";
import type { RolePermissionReview } from "@/domain/admin-user-actions";
import { updateUserRole } from "./user-admin-actions";

type EditableUser = { id: string; displayName: string; role: Role };

export function useUserProfileEditorController({ editingUser, closeEditor, setError, setMessage, refreshUser }: {
  editingUser: EditableUser | null;
  closeEditor: () => void;
  setError: (message: string) => void;
  setMessage: (message: string) => void;
  refreshUser: (id: string) => Promise<void>;
}) {
  const [savingEdit, setSavingEdit] = useState(false);
  const [review, setReview] = useState<{ userId: string; nextRole: Role; value: RolePermissionReview } | null>(null);
  const permissionReview = review?.userId === editingUser?.id ? review : null;

  async function handleSaveUserEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingUser || savingEdit) return;
    setSavingEdit(true);
    setError("");
    setMessage("");
    const formData = new FormData(event.currentTarget);
    const displayName = String(formData.get("displayName") ?? "").trim();
    const role = String(formData.get("role") ?? "") as Role;
    try {
      const result = await updateUserRole({ userId: editingUser.id, displayName, nextRole: role,
        permissionReview: permissionReview?.nextRole === role && formData.get("confirmPermissions") === "on" ? permissionReview.value : undefined });
      if (!result.ok) {
        if (result.code === "PERMISSION_REVIEW_REQUIRED" && result.detail) setReview({ userId: editingUser.id, nextRole: role, value: result.detail });
        return setError(result.message ?? "Could not update user profile.");
      }
      setReview(null);
      closeEditor();
      setMessage(`User profile updated for ${displayName}.`);
      void refreshUser(editingUser.id);
    } catch {
      setError("Network error while updating user profile.");
    } finally {
      setSavingEdit(false);
    }
  }

  return { savingEdit, handleSaveUserEdit, permissionReview: permissionReview?.value, clearPermissionReview: () => setReview(null) };
}
