"use client";

const listeners = new Set<() => void>();
export function subscribeToVisits(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Call when somebody opens a page from the menu, the header, search or notifications. */
export function visitFromMenu() {
  listeners.forEach((listener) => listener());
}
