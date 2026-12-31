"use client";

import { useState } from "react";
import { ArrowRight, Plus, Shield } from "lucide-react";
import { CONTACT_CONFIRMATION_MONTHS, PROFILE_KEPT_MONTHS, type CustomerDataEnd } from "@/domain/customer-data-periods";
import type { DuplicateReason } from "@/domain/customer-duplicates";
import type { CustomerLevelRule } from "@/domain/customer-levels";
import { isCustomerLinkEligible } from "@/domain/customer-link-eligibility";
import { permissionLabel } from "@/lib/permissions";
import { orderDay, orderLitres, orderMoney, type ProductLabel } from "../orders/list/order-presentation";
import type { AdminQueryFailure } from "../shared/admin-query-result";
import { shopToday } from "../shared/shop-location";
import { AdminButton, AdminButtonLink, AdminField, AdminSelect, initials } from "../ui/admin-controls";
import { AdminListPreview, usePhone } from "../ui/admin-list";
import { AdminNote } from "../ui/admin-messages";
import { ContactButtons, contactLine, duplicateSentence, LevelBadge, orderedBy, OrderLine, type CustomerPermissions } from "./customer-presentation";
import { CustomerNote, type NoteDraft } from "./customer-note";
import { JoinButton, JoinDialog, JoinFields, KeepBothDialog, useJoin, type JoinedCustomer } from "./join-profiles";
import { usePersonalData } from "./personal-data";
import type { CustomerProfile, OrderItem } from "./types/customer-profile";
import type { CustomerRow } from "./types/customer-row";

export const newOrderPath = (id: string) => `/admin/manual-orders?customer=${encodeURIComponent(id)}`;

/** Who is calling: contact, what they buy, the note and the latest orders. */
export function CustomerPreview({ customer, rule, orders, failure, onRetry, products, permissions, draft, onDraft, onChanged, onEdit, onClose }: {
  customer: CustomerRow;
  rule?: CustomerLevelRule;
  /** Null while they load. */
  orders: OrderItem[] | null;
  failure: AdminQueryFailure | null;
  onRetry: () => void;
  products: ProductLabel[];
  permissions: CustomerPermissions;
  draft: NoteDraft | null;
  onDraft: (draft: NoteDraft | null) => void;
  onChanged: () => void;
  onEdit: () => void;
  onClose: () => void;
}) {
  const { metrics } = customer;
  const erased = !isCustomerLinkEligible(customer);
  return (
    <AdminListPreview id={customer.id} title={customer.name} lead={<span className="ui-account-initials" aria-hidden="true">{initials(customer.name)}</span>} badge={metrics?.level && <LevelBadge level={metrics.level} rule={rule} />} onClose={onClose} actions={!erased && (permissions.canCreateOrder || permissions.canEdit) && <>
      {permissions.canCreateOrder && <AdminButtonLink kind={draft ? "second" : "main"} href={newOrderPath(customer.id)} icon={<Plus aria-hidden="true" />}>New order</AdminButtonLink>}
      {permissions.canEdit && <AdminButton onClick={onEdit}>Edit profile</AdminButton>}
    </>}>
      <div className="ui-customer-contact"><p>{contactLine(customer)}</p>{!erased && <ContactButtons customer={customer} />}</div>
      {metrics && <ul className="ui-customer-figures" aria-label="Orders in total">
        <li><strong>{metrics.totalOrders}</strong><small>{metrics.totalOrders === 1 ? "order" : "orders"}</small></li>
        <li><strong>{orderLitres(metrics.lifetimeLitres)}</strong><small>in total</small></li>
        <li><strong>{orderMoney(metrics.totalSpendCents)}</strong><small>spent</small></li>
      </ul>}
      {!erased && <CustomerNote key={customer.id} customer={customer} canEdit={permissions.canEdit} draft={draft} onDraft={onDraft} onSaved={onChanged} />}
      <LatestOrders customer={customer} orders={orders} failure={failure} onRetry={onRetry} products={products} />
    </AdminListPreview>
  );
}

function LatestOrders({ customer, orders, failure, onRetry, products, children }: { customer: CustomerRow; /** Null while they load. */ orders: OrderItem[] | null; failure: AdminQueryFailure | null; onRetry: () => void; products: ProductLabel[]; children?: React.ReactNode }) {
  const latest = orders && [...orders].sort((a, b) => b.fulfillmentDate.localeCompare(a.fulfillmentDate)).slice(0, 3);
  return (
    <section className="ui-customer-latest" aria-label="Latest orders">
      <h3>Latest orders</h3>
      {latest ? latest.length > 0 ? <ul>{latest.map((order) => <li key={order.id}><OrderLine order={order} products={products} by={orderedBy(order, customer)} /></li>)}</ul> : <p className="ui-customer-quiet">No orders yet.</p>
        : failure ? <AdminNote kind="blocking-error" text="The orders did not load." action={<AdminButton size="small" onClick={onRetry}>Try again</AdminButton>} />
          : <p role="status" className="ui-customer-quiet">Loading the orders</p>}
      <AdminButtonLink kind="quiet" size="small" className="ui-customer-open" href={`/admin/customers/${customer.id}`}>Open profile<ArrowRight aria-hidden="true" /></AdminButtonLink>
      {children}
    </section>
  );
}

const shortDay = (date: string) => orderDay(date, { names: false });
function whyDataEnds({ on, because, from }: CustomerDataEnd, over: boolean) {
  if (because === "HOLD") return `The hold ${over ? "ended" : "ends"} on ${shortDay(on)}.`;
  const start = from && { ORDER: `Last order on ${shortDay(from)}.`, MESSAGE: `Last message on ${shortDay(from)}.`, ADDED: `Added on ${shortDay(from)}, and never ordered.`, CONTACT: `Contact confirmed on ${shortDay(from)}.` }[because];
  return `${start ? `${start} ` : ""}The ${because === "CONTACT" ? CONTACT_CONFIRMATION_MONTHS : PROFILE_KEPT_MONTHS} months ${over ? "ended" : "end"} on ${shortDay(on)}.`;
}

/** Keep the customer or erase them, before their time is over (#1225). */
export function EndingPreview({ customer, end, profile, failure, onRetry, rule, products, canErase, onChanged, onClose }: {
  customer: CustomerRow;
  end: CustomerDataEnd;
  /** Null while it loads. Erasing waits for it, because the dialog says what goes. */
  profile: CustomerProfile | null;
  failure: AdminQueryFailure | null;
  onRetry: () => void;
  rule?: CustomerLevelRule;
  products: ProductLabel[];
  canErase: boolean;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { metrics } = customer;
  const { hold, dialogs, show } = usePersonalData({ data: profile ?? { customer, orders: [], erasableReviewCount: 0 }, onChanged, keptUntil: end.on });
  const over = end.on < shopToday();
  return <>
    <AdminListPreview id={customer.id} title={customer.name} lead={<span className="ui-account-initials" aria-hidden="true">{initials(customer.name)}</span>} badge={metrics?.level && <LevelBadge level={metrics.level} rule={rule} />} onClose={onClose} actions={<>
      <AdminButton kind="main" onClick={() => show("confirm")}>Keep {CONTACT_CONFIRMATION_MONTHS} months</AdminButton>
      {canErase && !hold && <AdminButton disabled={!profile} icon={<Shield aria-hidden="true" />} onClick={() => show("erase")}>Erase</AdminButton>}
    </>}>
      <AdminNote kind="blocking-warning" title={over ? "The time is over. Keep this customer?" : "Keep this customer?"} text={whyDataEnds(end, over)} />
      <div className="ui-customer-contact"><p>{contactLine(customer)}</p><ContactButtons customer={customer} /></div>
      <p className="ui-customer-quiet">Ask the customer first. If they want to stay, press Keep.{canErase && hold && ` To erase before ${shortDay(hold)}, release the hold in the profile.`}</p>
      <dl className="ui-customer-pair">
        <div><dt>Orders</dt><dd>{metrics?.totalOrders ?? 0}</dd></div>
        <div><dt>In total</dt><dd>{orderLitres(metrics?.lifetimeLitres ?? 0)}, {orderMoney(metrics?.totalSpendCents ?? 0)}</dd></div>
        <div><dt>Offers</dt><dd>{customer.marketingConsent ? "Agreed" : "Not agreed"}</dd></div>
        {customer.notes && <div><dt>Note</dt><dd>{customer.notes}</dd></div>}
        {end.because === "HOLD" && customer.retentionHoldReason && <div><dt>Reason for the hold</dt><dd>{customer.retentionHoldReason}</dd></div>}
      </dl>
      <LatestOrders customer={customer} orders={profile?.orders ?? null} failure={failure} onRetry={onRetry} products={products}>
        <AdminButton kind="quiet" size="small" className="ui-customer-hold" onClick={() => show("hold")}>Keep until another day</AdminButton>
      </LatestOrders>
    </AdminListPreview>
    {dialogs}
  </>;
}

type DuplicateProps = { customer: CustomerRow; canResolve: boolean; onJoined: (kept: JoinedCustomer) => void; onKept: () => void; onClose: () => void };

/** One profile and the one it may be the same person as. */
export function DuplicatePreview(props: DuplicateProps) {
  const others = props.customer.duplicate?.pairedWith ?? [];
  const [chosen, setChosen] = useState("");
  const otherId = others.includes(chosen) ? chosen : others[0];
  if (!otherId) return null;
  return <DuplicatePair key={otherId} {...props} otherId={otherId} several={others.length > 1} onOther={setChosen} />;
}

function DuplicatePair({ customer, otherId, several, canResolve, onOther, onJoined, onKept, onClose }: DuplicateProps & { otherId: string; several: boolean; onOther: (id: string) => void }) {
  const phone = usePhone();
  const [dialog, setDialog] = useState<"join" | "keep" | null>(null);
  const join = useJoin(customer.id, otherId, onJoined);
  const sides = join.pair && [join.pair.keep, join.pair.other];
  const own = sides?.find((side) => side.customer.id === customer.id);
  const other = sides?.find((side) => side.customer.id === otherId);
  const matches = own?.identityConflicts ?? [];
  const reasons: DuplicateReason[] = matches.find(({ id }) => id === otherId)?.reasons ?? customer.duplicate?.reasons ?? [];
  const keepBoth = <AdminButton disabled={!other || join.busy} onClick={() => setDialog("keep")}>Keep both</AdminButton>;
  return <>
    <AdminListPreview id={customer.id} title="Same person?" onClose={onClose} actions={canResolve && (phone
      ? <>{keepBoth}<JoinButton join={join} /></>
      : <><AdminButton kind="main" onClick={() => setDialog("join")}>Compare</AdminButton>{keepBoth}</>)}>
      <AdminNote kind="blocking-warning" text={duplicateSentence(reasons)} />
      {!canResolve && <AdminNote kind="information" id="customers-duplicates-view-only" title="You can look, but not join profiles." text={`Ask an admin for the permission “${permissionLabel("customers.identity.resolve")}”.`} />}
      {several && matches.length > 1 && <AdminField label="Compare with">{(control) => <AdminSelect {...control} value={otherId} disabled={join.busy} onChange={(event) => onOther(event.target.value)}>{matches.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</AdminSelect>}</AdminField>}
      {phone && canResolve ? <JoinFields join={join} phone /> : <>
        <dl className="ui-customer-pair">
          <div><dt>Name</dt><dd>{customer.name}</dd></div>
          <div><dt>Other name</dt><dd>{other?.customer.name ?? "…"}</dd></div>
          <div><dt>Orders</dt><dd>{customer.metrics?.totalOrders ?? 0} and {other?.metrics.totalOrders ?? "…"}</dd></div>
        </dl>
        {join.failure && !dialog && !join.pair && <AdminNote kind="blocking-error" title={join.failure.title} text={join.failure.text} action={<AdminButton size="small" saving={join.busy} onClick={join.submit}>Try again</AdminButton>} />}
      </>}
    </AdminListPreview>
    {dialog === "join" && <JoinDialog join={join} phone={phone} onClose={() => setDialog(null)} />}
    {dialog === "keep" && other && <KeepBothDialog id={customer.id} otherId={otherId} names={[customer.name, other.customer.name]} onClose={() => setDialog(null)} onKept={onKept} />}
  </>;
}
