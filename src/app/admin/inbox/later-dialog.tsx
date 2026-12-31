"use client";

import { useState } from "react";
import { instantInTimezone } from "@/lib/format";
import { orderMoment } from "../orders/list/order-presentation";
import { isCompleteDay } from "../shared/day-input";
import { shopTimezone, shopToday } from "../shared/shop-location";
import { AdminButton, AdminField, AdminRadioCards } from "../ui/admin-controls";
import { AdminDialog } from "../ui/primitives";
import { laterChoices, type LaterChoice } from "./later-times";

export function LaterDialog({ name, busy, onClose, onChoose }: { name: string; busy: boolean; onClose: () => void; onChoose: (until: Date) => void }) {
  const [choices] = useState(() => laterChoices(new Date(), shopTimezone()));
  const [choice, setChoice] = useState<LaterChoice | "own">("hours");
  const [day, setDay] = useState(shopToday);
  const [time, setTime] = useState("");
  const [error, setError] = useState("");

  function submit() {
    const chosen = choices.find(({ id }) => id === choice);
    if (chosen) { onChoose(chosen.at); return; }
    if (!isCompleteDay(day) || !time) { setError("Choose a day and a time."); return; }
    const at = instantInTimezone(day, time, shopTimezone());
    if (at.getTime() <= Date.now()) { setError("Choose a time later than now."); return; }
    onChoose(at);
  }

  return <AdminDialog title="Set for later" description={`${name} moves to Later and comes back to Needs reply at the time you choose, or as soon as they write.`} busy={busy} unsaved={false} onClose={onClose} onSubmit={submit}
    actions={<AdminButton type="submit" kind="main" saving={busy}>Set for later</AdminButton>}>
    <AdminRadioCards label="When" value={choice} onChange={(next) => { setChoice(next); setError(""); }} options={[...choices.map(({ id, label, at }) => ({ value: id as LaterChoice | "own", label, text: orderMoment(at.toISOString()) })), { value: "own", label: "Choose a time" }]} />
    {choice === "own" && <div className="ui-inbox-own-time">
      <AdminField label="Day" error={error || undefined}>{(control) => <input {...control} type="date" min={shopToday()} value={day} onChange={(event) => { setDay(event.target.value); setError(""); }} />}</AdminField>
      <AdminField label="Time">{(control) => <input {...control} type="time" value={time} onChange={(event) => { setTime(event.target.value); setError(""); }} />}</AdminField>
    </div>}
  </AdminDialog>;
}
