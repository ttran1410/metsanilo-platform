"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

const subscribe = () => () => undefined;

/** Puts a page's own buttons in the header row, which the page frame renders. Give them `ui-header-new` and a `span`, so a phone shows only the icon. */
export function AdminHeaderActions({ children }: { children: ReactNode }) {
  const slot = useSyncExternalStore(subscribe, () => document.getElementById("ui-header-actions"), () => null);
  return slot && createPortal(children, slot);
}
