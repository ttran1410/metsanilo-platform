"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { permissionLabel, type Permission } from "@/lib/permissions";
export { AdminCard, AdminConfirmDialog, AdminDataTable, AdminFeedback, AdminFieldError, AdminFilterBar, AdminNotFoundState, AdminPermissionGate, AdminRecordCard, AdminSelectionToolbar, AdminStatusBadge, AdminTimeline, formatAdminMoney, formatAdminReference, useAdminDialogFocus } from "./ui/primitives";

export function AdminPageHeader({ eyebrow, title, description, meta, actions }: { eyebrow?: string; title: string; description?: string; meta?: ReactNode; actions?: ReactNode }) {
  return <div className="admin-page-header"><div><p className="eyebrow">{eyebrow ?? "METSÄNILO OPERATIONS"}</p><h1>{title}</h1>{description && <p className="admin-page-lede">{description}</p>}</div>{(meta || actions) && <div className="admin-page-meta">{meta}{actions && <div className="admin-page-actions">{actions}</div>}</div>}</div>;
}

/** A live notice with `takeFocus` scrolls into view and gets focus when it appears. Errors do so by default. */
export function AdminNotice({ children, tone = "neutral", live = false, takeFocus = tone === "error" }: { children: ReactNode; tone?: "neutral" | "error" | "success" | "warning"; live?: boolean; takeFocus?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (live && takeFocus) ref.current?.focus(); }, [live, takeFocus, children]);
  return <div ref={ref} className={`admin-notice admin-notice-${tone}`} role={live ? (tone === "error" ? "alert" : "status") : tone === "error" ? "alert" : undefined} tabIndex={takeFocus ? -1 : undefined}>{children}</div>;
}

/** A form the user can't change stays visible but read-only, with this notice naming the missing permission (#455). */
export function AdminViewOnlyNotice({ permission }: { permission: Permission }) {
  return <AdminNotice>View only: you need the <strong>{permissionLabel(permission)}</strong> permission to change this.</AdminNotice>;
}

export function AdminLoadingState({ label = "Loading…" }: { label?: string }) {
  return <div className="admin-state-card" role="status"><span className="admin-state-spinner" aria-hidden="true" />{label}</div>;
}

export function AdminEmptyState({ title, description }: { title: string; description?: string }) {
  return <div className="admin-state-card"><strong>{title}</strong>{description && <span>{description}</span>}</div>;
}

export function AdminPermissionState() {
  return <main className="shell py-10"><AdminNotice tone="error">You do not have permission to access this area.</AdminNotice></main>;
}
