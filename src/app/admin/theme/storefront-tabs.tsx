"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { newStorefrontLooks } from "@/domain/storefront-looks";
import { AdminButton, AdminButtonLink } from "../ui/admin-controls";
import { AdminHeaderActions } from "../ui/admin-header-actions";
import "./storefront.css";

export type StorefrontAccess = { photos: boolean; theme: boolean };
type Tab = "theme" | "photos" | "history";

/** The parts of Storefront this person may open, and the way to the shop. Photos and Theme are two pages, because each has its own permission. */
export function StorefrontTabs({ current, access, tryOut, children }: { current: Tab; access: StorefrontAccess; /** Opens the shop in the look that customers do not see yet; `ready` when that choice is saved. */ tryOut?: { ready: boolean; onStart: () => void }; /** The main button, last in the header. */ children?: ReactNode }) {
  const tabs: Array<{ id: Tab; label: string; href: string; open: boolean }> = [
    { id: "theme", label: newStorefrontLooks().length > 0 ? "Look and theme" : "Theme", href: "/admin/theme", open: access.theme },
    { id: "photos", label: "Photos", href: "/admin/media", open: access.photos },
    { id: "history", label: "History", href: "/admin/theme?view=history", open: access.theme },
  ];
  return <>
    <AdminHeaderActions>{tryOut
      ? <AdminButton className="ui-header-new" icon={<ExternalLink aria-hidden="true" />} aria-disabled={!tryOut.ready || undefined} onClick={() => { if (tryOut.ready) tryOut.onStart(); }}><span>Try in the shop</span></AdminButton>
      : <AdminButtonLink className="ui-header-new" href="/fi" target="_blank" rel="noreferrer" icon={<ExternalLink aria-hidden="true" />}><span>Open shop</span></AdminButtonLink>}{children}</AdminHeaderActions>
    <nav className="ui-storefront-tabs" aria-label="Storefront">{tabs.filter(({ open }) => open).map(({ id, label, href }) => <Link key={id} href={href} aria-current={id === current ? "page" : undefined}>{label}</Link>)}</nav>
  </>;
}
