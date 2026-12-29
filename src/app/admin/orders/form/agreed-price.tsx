"use client";

import { useState } from "react";
import { permissionLabel } from "@/lib/permissions";
import { AdminDialog } from "../../presentation";
import { AdminButton, AdminField } from "../../ui/admin-controls";
import { AdminNote } from "../../ui/admin-messages";
import { euroText, parseEuros } from "../detail/order-facts";
import { orderMoney } from "../list/order-presentation";

type Agreed = { cents: number; reason: string; /** The berries it was agreed for. */ item: string };
/** What the order was sold for, when it is changed. */
type Sold = { cents: number; item: string };

/**
 * The price of the berries. Without an agreed price it follows the berries. An agreed price belongs to the berries it
 * was agreed for, so after a change somebody must keep it or drop it before saving (#933).
 */
export function useAgreedPrice(item: string, normalCents: number, sold?: Sold) {
  const [agreed, setAgreed] = useState<Agreed | null>(() => sold && sold.cents !== normalCents ? { ...sold, reason: "" } : null);
  const cents = agreed?.cents ?? normalCents;
  return {
    cents,
    normalCents,
    /** The agreed price was for other berries. */
    undecided: agreed !== null && agreed.item !== item && agreed.cents !== normalCents,
    isAgreed: cents !== normalCents,
    reason: agreed?.reason ?? "",
    agree: (next: { cents: number; reason: string }) => setAgreed(next.cents === normalCents ? null : { ...next, item }),
    dropAgreed: () => setAgreed(null),
  };
}
export type AgreedPrice = ReturnType<typeof useAgreedPrice>;

/** Asks what happens to the agreed price. Keeping it asks for a reason, so it opens the dialog. */
export function PriceQuestion({ price, canChangePrice, onKeep }: { price: AgreedPrice; canChangePrice: boolean; onKeep: () => void }) {
  if (!price.undecided) return null;
  return (
    <div className="ui-entry-question">
      <AdminNote kind="blocking-warning" title={`${orderMoney(price.cents)} was agreed before this change.`} text={`The normal price is now ${orderMoney(price.normalCents)}.${canChangePrice ? "" : ` Keeping the agreed price needs the permission “${permissionLabel("orders.pricing")}”.`}`} />
      <div>
        {canChangePrice && <AdminButton size="small" onClick={onKeep}>Keep {orderMoney(price.cents)}</AdminButton>}
        <AdminButton size="small" onClick={price.dropAgreed}>Use {orderMoney(price.normalCents)}</AdminButton>
      </div>
    </div>
  );
}

export function AgreedPriceDialog({ price, onClose }: { price: AgreedPrice; onClose: () => void }) {
  const [amount, setAmount] = useState(euroText(price.cents));
  const [reason, setReason] = useState(price.undecided ? "" : price.reason);
  const [checked, setChecked] = useState(false);
  const cents = parseEuros(amount);
  const isNormal = cents === price.normalCents;
  const reasonError = !isNormal && reason.trim().length < 2 ? "Write a short reason. It is kept in the audit log." : undefined;
  function submit() {
    setChecked(true);
    if (cents === null || reasonError) return;
    price.agree({ cents, reason: reason.trim() });
    onClose();
  }
  return (
    <AdminDialog title="Change price" description={`The normal price is ${orderMoney(price.normalCents)}`} onClose={onClose} onSubmit={submit} actions={<AdminButton type="submit" kind="main">Use this price</AdminButton>}>
      <AdminField label="Berries €" error={checked && cents === null ? "Write an amount, such as 40 or 12,50." : undefined}>{(control) => <input {...control} inputMode="decimal" autoComplete="off" value={amount} onChange={(event) => setAmount(event.target.value)} />}</AdminField>
      {!isNormal && <AdminField label="Reason" error={checked ? reasonError : undefined}>{(control) => <input {...control} maxLength={500} value={reason} placeholder="For example: discount for a regular customer" onChange={(event) => setReason(event.target.value)} />}</AdminField>}
    </AdminDialog>
  );
}
