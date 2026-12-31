"use client";

import { useState } from "react";
import { CircleCheck, Shield } from "lucide-react";
import { CONTACT_CONFIRMATION_MONTHS, PROFILE_KEPT_MONTHS } from "@/domain/customer-data-periods";
import { dateKeyInTimezone } from "@/lib/format";
import { orderDay } from "../../orders/list/order-presentation";
import { shopTimezone } from "../../shared/shop-location";
import { AdminButton, AdminButtonLink, AdminHelp } from "../../ui/admin-controls";
import { AdminNote } from "../../ui/admin-messages";
import type { CustomerPermissions } from "../customer-presentation";
import { renewContact } from "../customer-requests";
import { usePersonalData } from "../personal-data";
import type { CustomerProfile } from "../types/customer-profile";
import { CHANNELS } from "./customer-activity";
import { Fact } from "./customer-cards";

const day = (date: string) => orderDay(date, { names: false });
const shopDay = (at: string) => day(dateKeyInTimezone(shopTimezone(), at));

const KEPT_BECAUSE = { ORDER: `${PROFILE_KEPT_MONTHS} months after the last order`, MESSAGE: `${PROFILE_KEPT_MONTHS} months after the last message`, ADDED: `${PROFILE_KEPT_MONTHS} months after the profile was added`, CONTACT: `${CONTACT_CONFIRMATION_MONTHS} months after the confirmed contact`, HOLD: "The hold ends" };

/** Consent, how long the data may stay, and erasing it. */
export function PersonalDataCard({ profile, permissions: { canErase, canRetain, canReadOrders }, onChanged }: { profile: CustomerProfile; permissions: CustomerPermissions; onChanged: () => void }) {
  const { customer, anonymized, dataEnd } = profile;
  const { hold, open, busy, dialog, note, dialogs, show, run } = usePersonalData({ data: profile, onChanged });
  const [now] = useState(() => new Date().toISOString());

  if (anonymized) return (
    <section className="ui-order-card ui-order-box"><h2>Personal data</h2><p className="ui-customer-erased"><CircleCheck aria-hidden="true" />Personal data erased</p><p className="ui-order-quiet">Orders and totals are kept for your reports.</p></section>
  );

  const confirmed = customer.contactConfirmationExpiresAt && customer.contactConfirmationExpiresAt > now ? customer.contactConfirmationExpiresAt : null;
  const canRenew = confirmed && customer.contactConfirmationChannel && customer.contactConfirmationChannel !== "MIGRATION";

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
      {dialogs}
    </section>
  );
}
