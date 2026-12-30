"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

const subscribe = () => () => undefined;

/** Puts a page's own buttons in the header row, which the page frame renders. Give them `ui-header-new` and a `span`: a phone then shows only the icon of a second button. A main one takes the place of New order and is "+ New" on a phone, so write what is new in a `span` of its own: `<span>New<span> customer</span></span>`. */
export function AdminHeaderActions({ children }: { children: ReactNode }) {
  return <HeaderSlot id="ui-header-actions">{children}</HeaderSlot>;
}

/** The heading of a page that knows its title only after it has loaded. The page passes `heading={<AdminHeadingSlot />}` to its frame. */
export function AdminHeading({ children }: { children: ReactNode }) {
  return <HeaderSlot id="ui-header-heading">{children}</HeaderSlot>;
}
export const AdminHeadingSlot = () => <span id="ui-header-heading" className="ui-header-heading" />;

/** The way back of a page with steps, where the arrow first goes to the step before. The page passes `back` as well, for its first step. */
export function AdminHeaderBack({ children }: { children: ReactNode }) {
  return <HeaderSlot id="ui-header-back">{children}</HeaderSlot>;
}

function HeaderSlot({ id, children }: { id: string; children: ReactNode }) {
  const slot = useSyncExternalStore(subscribe, () => document.getElementById(id), () => null);
  return slot && createPortal(children, slot);
}
