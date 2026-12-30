"use client";

import { useState } from "react";
import { Info } from "lucide-react";
import { orderLitres } from "../orders/list/order-presentation";
import { AdminButton, AdminField, AdminRadioCards, AdminSelect } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { AdminDialog } from "../ui/primitives";
import { CLOSE_REASONS, longDay, lowerFirst, onDay, reasonText, type BerryDay } from "./day-model";

export const InfoNote = ({ text }: { text: string }) => <div className="ui-note ui-note-new"><Info aria-hidden="true" /><p>{text}</p></div>;

type DayDialogProps = { berry: string; day: BerryDay; today: string; saving: boolean; onClose: () => void };
const OTHER = "Another reason";
const NO_SALES = "Customers do not order from this day, so this does not change sales.";

/** The reason is required: the audit log and the day itself show it. */
export function CloseDayDialog({ berry, day, today, phone, saving, onClose, onSubmit }: DayDialogProps & { phone: boolean; onSubmit: (reason: string) => void }) {
  const [choice, setChoice] = useState(CLOSE_REASONS[0]);
  const [own, setOwn] = useState("");
  const [tried, setTried] = useState(false);
  const reason = choice === OTHER ? own.trim() : choice;
  const error = tried && reason.length < 2 ? "Write a short reason. It is kept in the audit log." : undefined;
  const stay = `${orderLitres(day.reservedMl)} you already have stay.`;
  return <AdminDialog title={phone ? `Close ${lowerFirst(berry)} ${onDay(day.date, today)}?` : `Close ${longDay(day.date)}?`} description={phone ? "Customers cannot reserve it." : berry} busy={saving} cancelLabel={null} onClose={onClose}
    onSubmit={() => { if (reason.length < 2) setTried(true); else onSubmit(reason); }}
    actions={(close) => <div className="ui-avail-actions"><AdminButton kind={phone ? "second" : "quiet"} disabled={saving} onClick={close}>Keep open</AdminButton><AdminButton type="submit" kind="main" saving={saving}>Close the day</AdminButton></div>}>
    {phone
      ? <AdminField label="Reason">{(control) => <AdminSelect {...control} value={choice} onChange={(event) => setChoice(event.target.value)}>{[...CLOSE_REASONS, OTHER].map((item) => <option key={item}>{item}</option>)}</AdminSelect>}</AdminField>
      : <AdminRadioCards label="Reason" value={choice} options={[...CLOSE_REASONS, OTHER].map((item) => ({ value: item, label: item }))} onChange={setChoice} />}
    {choice === OTHER && <AdminField label="Your reason" error={error}>{(control) => <input {...control} value={own} maxLength={500} autoFocus onChange={(event) => setOwn(event.target.value)} />}</AdminField>}
    {day.resumes ? <InfoNote text={`Customers cannot order this day now, and it stays closed when ${day.resumes}. Orders you already have stay.`} /> : !day.sells ? <InfoNote text={NO_SALES} /> : phone ? day.reservedMl > 0 && <InfoNote text={stay} /> : <InfoNote text="Customers cannot reserve this day. Orders you already have stay." />}
  </AdminDialog>;
}

export function ReopenDayDialog({ berry, day, saving, onClose, onSubmit }: DayDialogProps & { onSubmit: () => void }) {
  const row = day.row!;
  const leftMl = row.capacityMl - row.reservedMl;
  return <AdminDialog title={`Reopen ${longDay(day.date)}?`} description={row.manualSoldOutReason ? `${berry}, closed: ${reasonText(row.manualSoldOutReason)}` : berry} busy={saving} cancelLabel={null} onClose={onClose} onSubmit={() => { if (leftMl > 0) onSubmit(); }}
    actions={<div className="ui-avail-actions"><AdminButton kind="quiet" disabled={saving} onClick={onClose}>Keep closed</AdminButton><AdminButton type="submit" kind="main" saving={saving} disabled={leftMl <= 0}>Reopen the day</AdminButton></div>}>
    {leftMl <= 0
      ? <AdminNote kind="blocking-error" title="No litres are left to sell." text={row.capacityMl > 0 ? `All ${orderLitres(row.capacityMl)} are reserved. Raise the capacity first.` : "Raise the capacity first."} />
      : <AdminNote kind="blocking-warning" text={day.sells ? `Customers can reserve again at once. ${orderLitres(leftMl)} will be on sale.` : day.resumes ? `Customers still cannot reserve until ${day.resumes}. The day has ${orderLitres(leftMl)} free.` : NO_SALES} />}
  </AdminDialog>;
}
