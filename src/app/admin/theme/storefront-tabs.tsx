"use client";

import Link from "next/link";
import { ExternalLink } from "lucide-react";
import type { StorefrontThemeKey } from "@/domain/storefront-themes";
import { AdminButtonLink } from "../ui/admin-controls";
import { AdminHeaderActions } from "../ui/admin-header-actions";
import "./storefront.css";

export type StorefrontAccess = { photos: boolean; theme: boolean };
type Tab = "theme" | "photos" | "history";

/** The parts of Storefront this person may open, and the way to the shop. Photos and Theme are two pages, because each has its own permission. */
export function StorefrontTabs({ current, access, trying }: { current: Tab; access: StorefrontAccess; /** Opens the shop in this theme, which customers do not see yet. */ trying?: StorefrontThemeKey }) {
  const tabs: Array<{ id: Tab; label: string; href: string; open: boolean }> = [
    { id: "theme", label: "Theme", href: "/admin/theme", open: access.theme },
    { id: "photos", label: "Photos", href: "/admin/media", open: access.photos },
    { id: "history", label: "History", href: "/admin/theme?view=history", open: access.theme },
  ];
  return <>
    <AdminHeaderActions><AdminButtonLink className="ui-header-new" href={trying ? `/fi?theme-preview=${trying}` : "/fi"} target="_blank" rel="noreferrer" icon={<ExternalLink aria-hidden="true" />}><span>{trying ? "Try in the shop" : "Open shop"}</span></AdminButtonLink></AdminHeaderActions>
    <nav className="ui-storefront-tabs" aria-label="Storefront">{tabs.filter(({ open }) => open).map(({ id, label, href }) => <Link key={id} href={href} aria-current={id === current ? "page" : undefined}>{label}</Link>)}</nav>
  </>;
}
