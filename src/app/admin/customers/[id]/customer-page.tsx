"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, FileQuestion, MessageCircle, Pencil, Phone, Plus } from "lucide-react";
import { permissionLabel } from "@/lib/permissions";
import { copyToClipboard } from "../../orders/detail/order-cards";
import type { ProductLabel } from "../../orders/list/order-presentation";
import { AdminConfirmDialog } from "../../presentation";
import { formatAdminQueryError } from "../../shared/admin-query-result";
import { useAdminListData } from "../../shared/use-admin-list";
import { useLeavingPage } from "../../shared/use-leaving-page";
import { AdminButton, AdminButtonLink, initials } from "../../ui/admin-controls";
import { AdminHeaderActions, AdminHeading } from "../../ui/admin-header-actions";
import { AdminListState, usePhone } from "../../ui/admin-list";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { AdminRowActionMenu } from "../../ui/admin-row-action-menu";
import { CustomerForm } from "../customer-form";
import { CustomerNote, type NoteDraft } from "../customer-note";
import { duplicateReason, LevelBadge, whatsAppLink, type CustomerPermissions } from "../customer-presentation";
import { newOrderPath } from "../customer-previews";
import { customerPath } from "../customer-requests";
import { JoinProfiles, KeepBothDialog } from "../join-profiles";
import type { CustomerProfile } from "../types/customer-profile";
import { BuyingCard, ContactCard, HistoryCard } from "./customer-cards";
import { PersonalDataCard } from "./personal-data-card";
import "../../orders/detail/order-page.css";
import "../customers.css";

/** Everything about one customer (#951). */
export function CustomerPage({ customerId, products, permissions }: { customerId: string; products: ProductLabel[]; permissions: CustomerPermissions }) {
  const { data, failure, reload, retry } = useAdminListData<CustomerProfile>(customerPath(customerId), "customer-detail", "The customer");
  const missing = failure?.code === "NOT_FOUND";
  if (failure) return (
    <main><AdminHeading>Customer</AdminHeading><AdminListState tone={missing ? undefined : "blocked"} icon={missing ? <FileQuestion aria-hidden="true" /> : <CircleAlert aria-hidden="true" />} title={missing ? "This customer does not exist" : "The customer did not load"} text={missing ? "The profile may have been joined with another one." : formatAdminQueryError(failure, "The customer did not load")}>
      {!missing && <AdminButton kind="main" onClick={retry}>Try again</AdminButton>}
      <AdminButtonLink href="/admin/customers">Back to customers</AdminButtonLink>
    </AdminListState></main>
  );
  if (!data) return <main className="ui-order-page"><AdminHeading>Customer</AdminHeading><div className="ui-order-columns ui-customer-loading" role="status"><span className="sr-only">Loading the customer</span><div><i /></div><div><i /><i /><i /></div></div></main>;
  return <CustomerView profile={data} products={products} permissions={permissions} reload={reload} />;
}

export function CustomerView({ profile, products, permissions, reload }: { profile: CustomerProfile; products: ProductLabel[]; permissions: CustomerPermissions; reload: () => void }) {
  const router = useRouter();
  const phone = usePhone();
  const { customer, metrics, anonymized, levelRule, identityConflicts } = profile;
  const { canEdit, canResolveIdentity, canCreateOrder } = permissions;
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  const [dialog, setDialog] = useState<"edit" | "join" | "keep" | null>(null);
  // The note was erased with everything else (#807).
  if (anonymized && draft) setDraft(null);
  const { leavingTo, leave, stay } = useLeavingPage(draft !== null && draft.text !== draft.saved);
  const [match] = identityConflicts;
  const close = () => setDialog(null);
  const edits = canEdit && !anonymized;
  const orders = canCreateOrder && !anonymized;
  // One main button: while the note is written, that is to save it.
  const orderKind = draft ? "second" : "main";
  const menu = [
    ...(customer.mobile ? [{ id: "sms", label: "Send a text message", onClick: () => { window.location.href = `sms:${customer.mobile}`; } }, { id: "copy", label: "Copy phone number", onClick: () => copyToClipboard(customer.mobile!) }] : []),
  ];

  const note = !anonymized && <section className="ui-order-card ui-order-box"><CustomerNote key={customer.id} customer={customer} canEdit={canEdit} draft={draft} onDraft={setDraft} onSaved={reload} /></section>;
  const contact = <ContactCard profile={profile} phone={phone} />;
  const buying = <BuyingCard profile={profile} phone={phone} />;
  const history = <HistoryCard profile={profile} products={products} permissions={permissions} phone={phone} onChanged={reload} />;
  const personal = <PersonalDataCard profile={profile} permissions={permissions} onChanged={reload} />;
  return <>
    <main className="ui-order-page ui-customer-page" data-bar={(phone && orders) || undefined}>
      <AdminHeading>{!phone && !anonymized && <span className="ui-account-initials" aria-hidden="true">{initials(customer.name)}</span>}{customer.name}{!phone && <LevelBadge level={metrics.level} rule={levelRule} />}</AdminHeading>
      <AdminHeaderActions>
        {edits && (phone
          ? <AdminButton kind="quiet" className="ui-button-icon" aria-label="Edit profile" title="Edit profile" icon={<Pencil aria-hidden="true" />} onClick={() => setDialog("edit")} />
          : <AdminButton icon={<Pencil aria-hidden="true" />} onClick={() => setDialog("edit")}>Edit</AdminButton>)}
        {phone && !anonymized && menu.length > 0 && <AdminRowActionMenu compact="header" label="More actions" items={menu} />}
        {!phone && orders && <AdminButtonLink kind={orderKind} className="ui-header-new" href={newOrderPath(customer.id)} icon={<Plus aria-hidden="true" />}><span>New order</span></AdminButtonLink>}
      </AdminHeaderActions>

      {phone && !anonymized && customer.mobile && <div className="ui-customer-reach">
        <a className="ui-button ui-button-second ui-button-large" href={`tel:${customer.mobile}`}><Phone aria-hidden="true" />Call</a>
        <a className="ui-button ui-button-second ui-button-large" href={whatsAppLink(customer.mobile)} target="_blank" rel="noreferrer"><MessageCircle aria-hidden="true" />WhatsApp</a>
      </div>}
      {match && <AdminNote kind="blocking-warning" title={`${match.name} may be the same person.`} text={`${duplicateReason(match.reasons)}.${identityConflicts.length > 1 ? ` ${identityConflicts.length - 1} more after this one.` : ""}`} action={canResolveIdentity && <span className="ui-customer-choices"><AdminButton size="small" onClick={() => setDialog("join")}>Compare</AdminButton><AdminButton size="small" onClick={() => setDialog("keep")}>Keep both</AdminButton></span>} />}
      {!canEdit && !anonymized && <AdminNote kind="information" id="customers-view-only" title="You can look, but not change customers." text={`Ask an admin for the permission “${permissionLabel("customers.write")}”.`} />}

      {phone ? <>{buying}{note}{history}{contact}{personal}</> : <div className="ui-order-columns"><div>{history}</div><div>{contact}{note}{buying}{personal}</div></div>}
      {phone && orders && <div className="ui-order-bar"><AdminButtonLink kind={orderKind} href={newOrderPath(customer.id)} icon={<Plus aria-hidden="true" />}>New order</AdminButtonLink></div>}
    </main>

    {dialog === "edit" && <CustomerForm customer={customer} canWriteConsent={permissions.canWriteConsent} onClose={close} onSaved={() => { close(); showAdminToast("Profile saved"); window.dispatchEvent(new Event("metsanilo:customers-updated")); reload(); }} />}
    {dialog === "join" && match && <JoinProfiles firstId={customer.id} secondId={match.id} phone={phone} onClose={close} onJoined={(kept) => { close(); if (kept.id === customer.id) reload(); else router.replace(`/admin/customers/${kept.id}`); }} />}
    {dialog === "keep" && match && <KeepBothDialog id={customer.id} otherId={match.id} names={[customer.name, match.name]} onClose={close} onKept={() => { close(); reload(); }} />}
    {leavingTo !== null && <AdminConfirmDialog open title="Leave without saving?" description="The note you wrote is not saved." confirmLabel="Discard the note" cancelLabel="Keep writing" destructive onCancel={stay} onConfirm={() => { setDraft(null); leave(); }} />}
  </>;
}
