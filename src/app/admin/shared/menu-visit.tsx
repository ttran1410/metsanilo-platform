"use client";

import { Fragment, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";

const NO_VISIT = { id: 0, href: "" };
let visit = NO_VISIT;
const listeners = new Set<() => void>();
export function subscribeToVisits(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Call when somebody opens `href` from the menu, the header, search or notifications. */
export function visitFromMenu(href: string) {
  visit = { id: visit.id + 1, href };
  listeners.forEach((listener) => listener());
}

/**
 * Around a page that reads its address only when it opens. The menu can lead to another view of the page you are on,
 * and then the page starts again from the new address.
 */
export function AdminMenuVisit({ children }: { children: ReactNode }) {
  const requested = useSyncExternalStore(subscribeToVisits, () => visit, () => NO_VISIT);
  const search = useSearchParams().toString();
  const address = `${usePathname()}${search && `?${search}`}`;
  const [opened, setOpened] = useState(requested.id);
  // The click comes before the new address; starting again then would show the old view.
  if (requested.id !== opened && requested.href === address) setOpened(requested.id);
  return <Fragment key={opened}>{children}</Fragment>;
}
