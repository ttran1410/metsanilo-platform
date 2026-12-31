"use client";

import { Clock, Eye } from "lucide-react";
import { AdminButton } from "../ui/admin-controls";
import type { Me } from "./inbox-presentation";
import type { InboxList } from "./inbox-requests";

/** Who answers the chat today. It is empty again the next day, by the shop's date. Watching locks nothing. */
export function WatchLine({ watcher, me, canReply, busy, onWatch, onStop }: { watcher: InboxList["watcher"]; me: Me; canReply: boolean; busy: boolean; onWatch: () => void; onStop: () => void }) {
  const mine = watcher?.userId === me.id;
  return <div className="ui-inbox-watch" data-nobody={!watcher || undefined}>
    {watcher ? <Eye aria-hidden="true" /> : <Clock aria-hidden="true" />}
    <p role="status"><strong>{!watcher ? "Nobody" : mine ? "You" : watcher.name ?? "A colleague"}</strong> {mine ? "watch" : "watches"} the chat today</p>
    {canReply && <AdminButton saving={busy} onClick={mine ? onStop : onWatch}>{!watcher ? "I’m watching today" : mine ? "Stop" : "Take over"}</AdminButton>}
  </div>;
}
