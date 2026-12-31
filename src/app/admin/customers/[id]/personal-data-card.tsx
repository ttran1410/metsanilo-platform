"use client";

import { useState } from "react";
import { CircleCheck, Shield } from "lucide-react";
import { CONTACT_CONFIRMATION_MONTHS, PROFILE_KEPT_MONTHS } from "@/domain/customer-data-periods";
import { isClosedOrderStatus } from "@/domain/order-transitions";
import { dateKeyInTimezone } from "@/lib/format";
import { orderDay } from "../../orders/list/order-presentation";
import { shopTimezone, shopToday } from "../../shared/shop-location";
import { AdminConfirmDialog, AdminDialog } from "../../presentation";
import { DayInput } from "../../shared/day-input";
import { AdminButton, AdminButtonLink, AdminField, AdminHelp, AdminSegmented } from "../../ui/admin-controls";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { countOrders, type CustomerPermissions } from "../customer-presentation";
import { confirmContact, customerFailure, eraseCustomer, holdCustomer, releaseHold, renewContact, type ContactChannel, type CustomerFailure } from "../customer-requests";
import type { CustomerProfile } from "../types/customer-profile";
import { CHANNELS } from "./customer-activity";
import { Fact } from "./customer-cards";

const day = (date: string) => orderDay(date, { names: false });
const shopDay = (at: string) => day(dateKeyInTimezone(shopTimezone(), at));

const KEPT_BECAUSE = { ORDER: `${PROFILE_KEPT_MONTHS} months after the last order`, MESSAGE: `${PROFILE_KEPT_MONTHS} months after the last message`, ADDED: `${PROFILE_KEPT_MONTHS} months after the profile was added`, CONTACT: `${CONTACT_CONFIRMATION_MONTHS} months after the confirmed contact`, HOLD: "The hold ends" };

/** Consent, how long the data may stay, and erasing it. */
export function PersonalDataCard({ profile, permissions: { canErase, canRetain, canReadOrders }, onChanged }: { profile: CustomerProfile; permissions: CustomerPermissions; onChanged: () => void }) {
  const { customer, anonymized, orders, erasableReviewCount, dataEnd } = profile;
  const [dialog, setDialog] = useState<"confirm" | "hold" | "release" | "erase" | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<CustomerFailure | null>(null);
  const [now] = useState(() => new Date().toISOString());

  if (anonymized) return (
    <section className="ui-order-card ui-order-box"><h2>Personal data</h2><p className="ui-customer-erased"><CircleCheck aria-hidden="true" />Personal data erased</p><p className="ui-order-quiet">Orders and totals are kept for your reports.</p></section>
  );

  // The same two rules as `anonymizeCustomer`, which has the last word (#819).
  const hold = customer.retentionHoldUntil && customer.retentionHoldUntil > shopToday() ? customer.retentionHoldUntil.slice(0, 10) : null;
  const open = orders.filter(({ status }) => !isClosedOrderStatus(status)).sort((a, b) => a.fulfillmentDate.localeCompare(b.fulfillmentDate));
  const confirmed = customer.contactConfirmationExpiresAt && customer.contactConfirmationExpiresAt > now ? customer.contactConfirmationExpiresAt : null;
  const canRenew = confirmed && customer.contactConfirmationChannel && customer.contactConfirmationChannel !== "MIGRATION";

  function show(next: typeof dialog) { setFailure(null); setDialog(next); }
  async function run(request: () => Promise<unknown>, done: string, title = "Not saved.") {
    setBusy(true);
    setFailure(null);
    try {
      await request();
      setDialog(null);
      showAdminToast(done);
      onChanged();
    } catch (error) {
      const refused = customerFailure(error, title);
      setFailure(refused);
      // The page shows something old, such as an order that was opened since.
      if (refused.code === "CUSTOMER_HAS_OPEN_ORDERS" || refused.code === "CUSTOMER_RETENTION_HOLD_ACTIVE") onChanged();
    } finally { setBusy(false); }
  }
  const note = failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />;

  return (
    <section className="ui-order-card ui-order-box">
      <h2>Personal data</h2>
      {!dialog && note}
      <dl className="ui-order-money ui-customer-facts">
        <Fact label="Offers">{customer.marketingConsent ? <>Agreed{customer.marketingConsentAt && <small>{shopDay(customer.marketingConsentAt)}{customer.marketingConsentSource === "ORDER_FORM" && ", in the web shop"}</small>}</> : customer.marketingConsentStatus === "REVOKED" ? "Said no" : "Not agreed"}</Fact>
        {canRetain && dataEnd && <Fact label="Kept until">{day(dataEnd.on)}<small>{KEPT_BECAUSE[dataEnd.because]}</small></Fact>}
        {canRetain && <Fact label="Contact confirmed">{confirmed ? <>Until {shopDay(confirmed)}{customer.contactConfirmationChannel && <small>{CHANNELS[customer.contactConfirmationChannel] ?? customer.contactConfirmationChannel}{customer.contactConfirmedAt && `, ${shopDay(customer.contactConfirmedAt)}`}</small>}</> : "No"}</Fact>}
        {(canRetain || hold) && <Fact label="Hold">{hold ? <>Until {day(hold)}{customer.retentionHoldReason && <small>{customer.retentionHoldReason}</small>}</> : "None"}</Fact>}
      </dl>
      {canRetain && <div className="ui-customer-choices">
        {canRenew
          ? <AdminButton size="small" saving={busy && !dialog} onClick={() => void run(() => renewContact(customer.id), "Contact confirmed for 12 more months")}>Renew for 12 months</AdminButton>
          : <AdminButton size="small" onClick={() => show("confirm")}>Confirm contact</AdminButton>}
        {hold ? <AdminButton size="small" onClick={() => show("release")}>Release the hold</AdminButton> : <AdminButton size="small" onClick={() => show("hold")}>Set a hold</AdminButton>}
        <AdminHelp about="confirming and holds" text={`Personal data can be erased ${PROFILE_KEPT_MONTHS} months after the last order, or after the profile was added when there is none. A confirmed contact keeps it for ${CONTACT_CONFIRMATION_MONTHS} months. A hold keeps it until a day you choose, for example during a dispute.`} />
      </div>}
      {canErase && <>
        <p>If the customer asks, you can erase who they are. Orders and litres stay in your reports.</p>
        {hold && <AdminNote kind="blocking-warning" title={`There is a hold until ${day(hold)}.`} text={canRetain ? "Release it first." : "Somebody who may manage holds must release it first."} />}
        {open.length > 0 && <>
          <AdminNote kind="blocking-warning" title={open.length === 1 ? "1 order is still open." : `${open.length} orders are still open.`} text={open.length === 1 ? "Hand it over or cancel it first." : "Hand them over or cancel them first."} />
          {canReadOrders && <AdminButtonLink href={`/admin/orders/${open[0].id}`}>{open.length === 1 ? "Open the order" : "Open the first order"}</AdminButtonLink>}
        </>}
        {!hold && open.length === 0 && <AdminButton icon={<Shield aria-hidden="true" />} onClick={() => show("erase")}>Erase personal data</AdminButton>}
      </>}

      {dialog === "confirm" && <ConfirmDialog busy={busy} note={note} onClose={() => show(null)} onSend={(channel) => void run(() => confirmContact(customer.id, channel), "Contact confirmed for 12 months")} />}
      {dialog === "hold" && <HoldDialog busy={busy} note={note} onClose={() => show(null)} onSend={(until, reason) => void run(() => holdCustomer(customer.id, until, reason), `Data kept until ${day(until)}`)} />}
      {dialog === "release" && <AdminConfirmDialog open title="Release the hold?" description="The personal data can then be erased." confirmLabel="Release the hold" onCancel={() => show(null)} onConfirm={() => run(() => releaseHold(customer.id), "Hold released")}>{note}</AdminConfirmDialog>}
      {dialog === "erase" && <AdminConfirmDialog open title={`Erase ${customer.name}’s personal data?`} description="This cannot be undone." confirmLabel="Erase personal data" cancelLabel="Keep the data" destructive onCancel={() => show(null)} onConfirm={() => run(() => eraseCustomer(customer.id), "Personal data erased", "Not erased.")}>
        {note}
        <div className="ui-customer-erase">
          <div><h3>Erased</h3><ul><li>Name, phone, email</li>{customer.secondNames?.length ? <li>{customer.secondNames.length === 1 ? "The name" : `The ${customer.secondNames.length} names`} under “Also orders”</li> : null}<li>Address and note</li>{erasableReviewCount > 0 && <li>Name on {erasableReviewCount === 1 ? "1 review" : `${erasableReviewCount} reviews`}</li>}</ul></div>
          <div><h3>Stays</h3><ul><li>{orders.length === 1 ? "1 order and its total" : `${countOrders(orders.length)} and their totals`}</li>{erasableReviewCount > 0 && <li>Review text and stars</li>}<li>Details written on old orders</li></ul></div>
        </div>
        {erasableReviewCount > 0 && <AdminNote kind="blocking-warning" text={erasableReviewCount === 1 ? "Read the review first. It may mention a name." : "Read the reviews first. They may mention a name."} />}
      </AdminConfirmDialog>}
    </section>
  );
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

function HoldDialog({ busy, note, onClose, onSend }: DialogProps<[string, string]>) {
  const [until, setUntil] = useState("");
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const dayError = !until ? "Choose a day." : until < shopToday() ? "Choose a day that has not passed." : undefined;
  const reasonError = reason.trim().length < 3 ? "Write a short reason." : undefined;
  return (
    <AdminDialog title="Keep the personal data" description="Only for a legal, accounting or dispute reason. Nobody can erase it before the day you choose." busy={busy} onClose={onClose} onSubmit={() => { setTried(true); if (!dayError && !reasonError) onSend(until, reason.trim()); }} actions={<AdminButton type="submit" kind="main" saving={busy}>Set the hold</AdminButton>}>
      {note}
      <AdminField label="Keep until" error={tried ? dayError : undefined}>{(control) => <DayInput {...control} value={until} onDay={setUntil} />}</AdminField>
      <AdminField label="Reason" error={tried ? reasonError : undefined}>{(control) => <input {...control} autoComplete="off" maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />}</AdminField>
    </AdminDialog>
  );
}
