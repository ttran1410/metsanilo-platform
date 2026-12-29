"use client";

import { useState } from "react";
import { useLeavingPage } from "./use-leaving-page";

type Draft = { text: string; /** What it was when the form opened. */ saved: string };

/**
 * Text being written in the preview of a list, with the address it was written at. When the address moves to another
 * record, by a click or by Back, the page stays where it was until the person answers `question`. A reload of the same
 * record does not touch the text.
 */
export function useListDraft<Text extends Draft, Address extends { open: string; page: number }>(latest: Address, change: (address: Address) => void) {
  const [draft, setDraft] = useState<(Text & { address: Address }) | null>(null);
  const moved = draft !== null && latest.open !== draft.address.open;
  const unsaved = draft !== null && draft.text !== draft.saved;
  const leaving = moved && unsaved;
  if (moved && !leaving) setDraft(null);
  // The list corrects a page that is gone, and staying must not go back to it.
  if (draft && !moved && latest.page !== draft.address.page) setDraft({ ...draft, address: latest });
  const address = leaving ? draft.address : latest;
  const { leavingTo, leave, stay } = useLeavingPage(unsaved);
  return {
    address,
    draft,
    /** Null ends the draft this was called with, not one that was started since. */
    onDraft: (next: Text | null) => setDraft((current) => next ? { ...next, address } : current === draft ? null : current),
    drop: () => setDraft(null),
    question: leaving || leavingTo !== null ? {
      onStay: () => { stay(); if (leaving) change(draft.address); },
      onDiscard: () => { setDraft(null); leave(); },
    } : null,
  };
}
