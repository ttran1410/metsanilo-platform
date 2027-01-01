"use client";

import { useState } from "react";
import { isClosedOrderStatus } from "@/domain/order-transitions";
import { orderDay } from "../orders/list/order-presentation";
import { AdminConfirmDialog, AdminDialog } from "../presentation";
import { DayInput } from "../shared/day-input";
import { shopToday } from "../shared/shop-location";
import { AdminButton, AdminField, AdminSegmented } from "../ui/admin-controls";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { countOrders } from "./customer-presentation";
import { confirmContact, customerFailure, eraseCustomer, holdCustomer, releaseHold, type ContactChannel, type CustomerFailure } from "./customer-requests";
import type { CustomerProfile } from "./types/customer-profile";

const countPlaces = (count: number) => count === 1 ? "1 place" : `${count} places`;
const day = (date: string) => orderDay(date, { names: false });

type PersonalDataOptions = {
  data: Pick<CustomerProfile, "customer" | "orders" | "erasableReviewCount" | "erasablePlaces" | "erasableConversationCount" | "erasableOrderLinkCount">;
  onChanged: () => void;
  /** A hold must keep the data longer than this day. */
  keptUntil?: string;
};

/** Keeping personal data longer or erasing it, with the dialogs: for the customer's page and for the list of data that ends soon (#1225). */
export function usePersonalData({ data: { customer, orders, erasableReviewCount, erasablePlaces, erasableConversationCount = 0, erasableOrderLinkCount = 0 }, onChanged, keptUntil }: PersonalDataOptions) {
  const [dialog, setDialog] = useState<"confirm" | "hold" | "release" | "erase" | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<CustomerFailure | null>(null);
  const [outdated, setOutdated] = useState(false);

  // The same two rules as `anonymizeCustomer`, which has the last word (#819).
  const hold = customer.retentionHoldUntil && customer.retentionHoldUntil > shopToday() ? customer.retentionHoldUntil.slice(0, 10) : null;
  const places = erasablePlaces ?? { all: 0, otherNumber: 0 };
  const open = orders.filter(({ status }) => !isClosedOrderStatus(status)).sort((a, b) => a.fulfillmentDate.localeCompare(b.fulfillmentDate));

  function changed() {
    setOutdated(false);
    window.dispatchEvent(new Event("metsanilo:customers-updated"));
    onChanged();
  }
  function show(next: typeof dialog) {
    setFailure(null);
    setDialog(next);
    if (!next && outdated) changed();
  }
  async function run(request: () => Promise<unknown>, done: string, title = "Not saved.") {
    setBusy(true);
    setFailure(null);
    try {
      await request();
      setDialog(null);
      showAdminToast(done);
      changed();
    } catch (error) {
      const refused = customerFailure(error, title);
      setFailure(refused);
      // The page shows something old, such as an order that was opened since. The reason can be read until the dialog closes.
      if (refused.code === "CUSTOMER_HAS_OPEN_ORDERS" || refused.code === "CUSTOMER_RETENTION_HOLD_ACTIVE") setOutdated(true);
    } finally { setBusy(false); }
  }
  const note = failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />;
  const dialogs = <>
    {dialog === "confirm" && <ConfirmDialog busy={busy} note={note} onClose={() => show(null)} onSend={(channel) => void run(() => confirmContact(customer.id, channel), "Contact confirmed for 12 months")} />}
    {dialog === "hold" && <HoldDialog keptUntil={keptUntil} busy={busy} note={note} onClose={() => show(null)} onSend={(until, reason) => void run(() => holdCustomer(customer.id, until, reason), `Data kept until ${day(until)}`)} />}
    {dialog === "release" && <AdminConfirmDialog open title="Release the hold?" description="The personal data can then be erased." confirmLabel="Release the hold" onCancel={() => show(null)} onConfirm={() => run(() => releaseHold(customer.id), "Hold released")}>{note}</AdminConfirmDialog>}
    {dialog === "erase" && <AdminConfirmDialog open title={`Erase ${customer.name}’s personal data?`} description="This cannot be undone." confirmLabel="Erase personal data" cancelLabel="Keep the data" destructive onCancel={() => show(null)} onConfirm={() => run(() => eraseCustomer(customer.id), "Personal data erased", "Not erased.")}>
      {note}
      <div className="ui-customer-erase">
        <div><h3>Erased</h3><ul><li>Name, phone, email</li>{customer.secondNames?.length ? <li>{customer.secondNames.length === 1 ? "The name" : `The ${customer.secondNames.length} names`} under “Also orders”</li> : null}<li>Address and note</li>{erasableReviewCount > 0 && <li>Name on {erasableReviewCount === 1 ? "1 review" : `${erasableReviewCount} reviews`}</li>}{places.all > 0 && <li>{countPlaces(places.all)} on the waiting list</li>}{erasableConversationCount > 0 && <li>{erasableConversationCount === 1 ? "1 conversation" : `${erasableConversationCount} conversations`} in the inbox</li>}{erasableOrderLinkCount > 0 && <li>Private link of {countOrders(erasableOrderLinkCount)}</li>}</ul></div>
        <div><h3>Stays</h3><ul><li>{orders.length === 1 ? "1 order and its total" : `${countOrders(orders.length)} and their totals`}</li>{erasableReviewCount > 0 && <li>Review text and stars</li>}<li>Details written on old orders</li></ul></div>
      </div>
      {erasableReviewCount > 0 && <AdminNote kind="blocking-warning" text={erasableReviewCount === 1 ? "Read the review first. It may mention a name." : "Read the reviews first. They may mention a name."} />}
      {places.otherNumber > 0 && <AdminNote kind="blocking-warning" text={`${countPlaces(places.otherNumber)} on the waiting list ${places.otherNumber === 1 ? "is" : "are"} linked to this customer’s conversation but ${places.otherNumber === 1 ? "has" : "have"} another phone number, so ${places.otherNumber === 1 ? "it" : "they"} may be for somebody else. Unlink ${places.otherNumber === 1 ? "it" : "them"} first to keep ${places.otherNumber === 1 ? "it" : "them"}.`} />}
    </AdminConfirmDialog>}
  </>;
  return { hold, open, busy, dialog, note, dialogs, show, run };
}

type DialogProps<Values extends unknown[]> = { busy: boolean; note: React.ReactNode; onClose: () => void; onSend: (...values: Values) => void };

function ConfirmDialog({ busy, note, onClose, onSend }: DialogProps<[ContactChannel]>) {
  const [channel, setChannel] = useState<ContactChannel>("PHONE");
  return (
    <AdminDialog title="Confirm the contact" description="Use this after you spoke with the customer. It lasts 12 months." busy={busy} onClose={onClose} onSubmit={() => onSend(channel)} actions={<AdminButton type="submit" kind="main" saving={busy}>Confirm contact</AdminButton>}>
      {note}
      <div className="ui-field"><span className="ui-field-label">How did you reach them?</span><AdminSegmented label="How did you reach them?" value={channel} options={[{ value: "PHONE", label: "Phone" }, { value: "WHATSAPP", label: "WhatsApp" }, { value: "SMS", label: "Text" }, { value: "OTHER", label: "Other" }]} onChange={setChannel} /></div>
    </AdminDialog>
  );
}

function HoldDialog({ keptUntil, busy, note, onClose, onSend }: DialogProps<[string, string]> & { keptUntil?: string }) {
  const [until, setUntil] = useState("");
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const dayError = !until ? "Choose a day." : until < shopToday() ? "Choose a day that has not passed." : keptUntil && until <= keptUntil ? `Choose a day after ${day(keptUntil)}.` : undefined;
  const reasonError = reason.trim().length < 3 ? "Write a short reason." : undefined;
  return (
    <AdminDialog title="Keep the personal data" description="Only for a legal, accounting or dispute reason. Nobody can erase it before the day you choose." busy={busy} onClose={onClose} onSubmit={() => { setTried(true); if (!dayError && !reasonError) onSend(until, reason.trim()); }} actions={<AdminButton type="submit" kind="main" saving={busy}>Set the hold</AdminButton>}>
      {note}
      <AdminField label="Keep until" error={tried ? dayError : undefined}>{(control) => <DayInput {...control} value={until} onDay={setUntil} />}</AdminField>
      <AdminField label="Reason" error={tried ? reasonError : undefined}>{(control) => <input {...control} autoComplete="off" maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />}</AdminField>
    </AdminDialog>
  );
}
