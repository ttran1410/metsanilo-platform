"use client";

import { useState, type ComponentProps } from "react";
import { Eye, EyeOff } from "lucide-react";
import { AdminField, AdminIconButton } from "../ui/admin-controls";
import "./password-field.css";

/** A password with an eye button, so nobody has to type it twice. */
export function PasswordField({ label, error, wrong, ...input }: Omit<ComponentProps<"input">, "id" | "type" | "className"> & { label: string; error?: string; /** Marks the field without a text of its own, when a message above says what is wrong. */ wrong?: boolean }) {
  const [shown, setShown] = useState(false);
  return (
    <AdminField label={label} error={error}>
      {(control) => (
        <span className="ui-password">
          <input {...control} {...input} aria-invalid={wrong || control["aria-invalid"]} aria-describedby={[control["aria-describedby"], input["aria-describedby"]].filter(Boolean).join(" ") || undefined} type={shown ? "text" : "password"} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          <AdminIconButton kind="quiet" label={`${shown ? "Hide" : "Show"} ${label.toLowerCase()}`} icon={shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />} onClick={() => setShown(!shown)} />
        </span>
      )}
    </AdminField>
  );
}
