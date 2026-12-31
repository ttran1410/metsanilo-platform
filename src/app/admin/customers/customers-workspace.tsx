"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, ChevronRight, FileQuestion, Plus, Users } from "lucide-react";
import { dataEndsSoon } from "@/domain/customer-data-periods";
import type { CustomerLevelRule } from "@/domain/customer-levels";
import { isCustomerLinkEligible } from "@/domain/customer-link-eligibility";
import { permissionLabel } from "@/lib/permissions";
import { copyToClipboard } from "../orders/detail/order-cards";
import { orderDay, orderLitres, orderMoney, type ProductLabel } from "../orders/list/order-presentation";
import { AdminConfirmDialog } from "../presentation";
import { formatAdminQueryError } from "../shared/admin-query-result";
import { useAdminListAddress, useAdminListData, useOpenRecord } from "../shared/use-admin-list";
import { shopToday } from "../shared/shop-location";
import { useListDraft } from "../shared/use-list-draft";
import { AdminButton, initials } from "../ui/admin-controls";
import { AdminHeaderActions } from "../ui/admin-header-actions";
import { AdminList, AdminListPreview, AdminListState, usePhone, type AdminListColumn } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { AdminRowActionMenu } from "../ui/admin-row-action-menu";
import { CustomerForm } from "./customer-form";
import type { NoteDraft } from "./customer-note";
import { contactLine, countOrders, DataEndBadge, duplicateReason, foundByName, LevelBadge, sentence, type CustomerPermissions } from "./customer-presentation";
import { CustomerPreview, DuplicatePreview, EndingPreview, newOrderPath } from "./customer-previews";
import { customerPath } from "./customer-requests";
import type { CustomerProfile } from "./types/customer-profile";
import type { CustomerRow } from "./types/customer-row";
import { CUSTOMERS_ADDRESS, CUSTOMERS_ADDRESS_WITHOUT_ENDING, customersRequestPath, LAST_ORDER_OPTIONS, nextCustomerSort, type CustomerView } from "./url-state";
import "./customers.css";

/** The counts cover the whole shop, not the search. */
type CustomerPage = { items: CustomerRow[]; total: number; summary: { totalCustomers: number; vipCount: number; regularCount: number; duplicateCount: number; /** Only with `customers.retention.manage`. */ endingCount?: number; consentCount: number }; levelRule: CustomerLevelRule };

const EMPTY: Record<CustomerView, { title: string; text: string; done?: boolean }> = {
  all: { title: "No customers yet", text: "A customer comes here with the first order, or when you add one." },
  vip: { title: "No VIP customers now", text: "A customer becomes a VIP by the rule in Settings, under Customer levels." },
  regulars: { title: "No regular customers now", text: "A customer becomes a regular by the rule in Settings, under Customer levels." },
  duplicates: { title: "No duplicates left", text: "New ones appear here when two profiles share a phone number, email or Facebook name.", done: true },
  ending: { title: "Nothing to decide now", text: "Customers appear here three months before their data may be erased.", done: true },
  consent: { title: "Nobody agreed to offers yet", text: "Customers can agree when they order, or you can write it on their profile." },
};

export function CustomersWorkspace({ products, permissions }: { products: ProductLabel[]; permissions: CustomerPermissions }) {
  const router = useRouter();
  const phone = usePhone();
  const [latest, change] = useAdminListAddress(permissions.canRetain ? CUSTOMERS_ADDRESS : CUSTOMERS_ADDRESS_WITHOUT_ENDING);
  const { address, draft, onDraft, question } = useListDraft<NoteDraft, typeof latest>(latest, change);
  const list = useAdminListData<CustomerPage>(customersRequestPath(address), "customers-list", "Customers");
  const row = list.data?.items.find(({ id }) => id === address.open);
  const duplicates = address.view === "duplicates";
  const ending = address.view === "ending";
  // A pair is compared from its two profiles. A link can still name somebody who is no duplicate any more.
  const comparing = duplicates && Boolean(row?.duplicate);
  const detail = useAdminListData<CustomerProfile>(address.open && !comparing && (list.data || !duplicates) ? customerPath(address.open) : null, "customer-detail", "The customer");
  const detailCustomer = useMemo(() => detail.data && { ...detail.data.customer, metrics: detail.data.metrics }, [detail.data]);
  const customer = useOpenRecord(row ?? detailCustomer, address.open, detail.failure !== null);
  // Who left the list since, such as after a new order, has the usual preview.
  const dataEnd = ending ? detail.data ? detail.data.dataEnd : row?.dataEnd : null;
  const deciding = dataEnd && dataEndsSoon(dataEnd, shopToday()) ? dataEnd : null;
  const [form, setForm] = useState<{ customer?: CustomerRow } | null>(null);

  const reload = () => { list.reload(); detail.reload(); };
  const close = () => change({ open: "" });
  const { canEdit, canCreateOrder, canResolveIdentity } = permissions;
  const summary = list.latest?.summary;
  const rule = list.latest?.levelRule;
  const waiting = summary?.duplicateCount ?? 0;
  const endingCount = summary?.endingCount ?? 0;
  const missing = detail.failure?.code === "NOT_FOUND";

  const foundBy = (item: CustomerRow) => { const other = foundByName(address.q, item); return other && <small>{other}</small>; };
  const name: AdminListColumn<CustomerRow> = { id: "name", label: "Customer", width: "32%", sort: "name", cell: (item) => <><span className="ui-customer-name"><strong>{item.name}</strong><LevelBadge level={item.metrics?.level} rule={rule} inRow /></span><small>{contactLine(item)}</small>{foundBy(item)}</> };
  const orders: AdminListColumn<CustomerRow> = { id: "orders", label: "Orders", width: "12%", align: "right", cell: ({ metrics }) => metrics?.totalOrders ?? 0 };
  const spent: AdminListColumn<CustomerRow> = { id: "spent", label: "Spent", width: "14%", align: "right", sort: "spent", cell: ({ metrics }) => <strong>{orderMoney(metrics?.totalSpendCents ?? 0)}</strong> };
  const lastDay = (day?: string | null) => day ? sentence(orderDay(day)) : <span className="ui-customer-quiet">None</span>;
  const columns: Array<AdminListColumn<CustomerRow>> = ending
    ? [name, orders,
      // A cancelled order counts for the end too.
      { id: "last", label: "Last order", width: "20%", cell: ({ dataEnd: end, metrics }) => lastDay(end?.because === "ORDER" ? end.from : metrics?.lastFulfillmentDate) },
      { id: "end", label: "Data ends", cell: (item) => item.dataEnd && <DataEndBadge on={item.dataEnd.on} /> }]
    : duplicates ? [name, orders, spent, { id: "reason", label: "Why it is here", cell: ({ duplicate }) => duplicate && duplicateReason(duplicate.reasons) }]
    : [name, orders,
      { id: "volume", label: "Volume", width: "13%", align: "right", sort: "volume", wide: true, cell: ({ metrics }) => orderLitres(metrics?.lifetimeLitres ?? 0) },
      spent,
      { id: "last", label: "Last order", cell: ({ metrics }) => lastDay(metrics?.lastFulfillmentDate) },
      { id: "more", label: "", width: "52px", align: "right", cell: (item) => <AdminRowActionMenu compact="row" label={`More actions for ${item.name}`} items={[
        { id: "profile", label: "Open profile", onClick: () => router.push(`/admin/customers/${item.id}`) },
        ...(isCustomerLinkEligible(item) ? [
          ...(canCreateOrder ? [{ id: "order", label: "New order", onClick: () => router.push(newOrderPath(item.id)) }] : []),
          ...(canEdit ? [{ id: "edit", label: "Edit profile", onClick: () => setForm({ customer: item }) }] : []),
          ...(item.mobile ? [{ id: "copy", label: "Copy phone number", onClick: () => copyToClipboard(item.mobile!) }] : []),
        ] : []),
      ]} /> }];

  return (
    <main className="contents">
      {canEdit && <AdminHeaderActions><AdminButton kind="main" className="ui-header-new" icon={<Plus aria-hidden="true" />} onClick={() => setForm({})}><span>New<span> customer</span></span></AdminButton></AdminHeaderActions>}
      <AdminList
        one="customer"
        many="customers"
        views={[
          { id: "all", label: "All", count: summary?.totalCustomers },
          { id: "vip", label: "VIP", count: summary?.vipCount },
          { id: "regulars", label: "Regulars", count: summary?.regularCount },
          { id: "duplicates", label: phone ? "Duplicates" : "Possible duplicates", count: summary?.duplicateCount },
          ...(permissions.canRetain ? [{ id: "ending" as const, label: phone ? "Data ends" : "Data ends soon", count: summary?.endingCount }] : []),
          { id: "consent", label: "Agreed to offers", count: summary?.consentCount },
        ]}
        view={address.view}
        search={{ label: phone ? "Name or phone" : "Name, phone or email", value: latest.q }}
        filters={[
          { name: "last", label: "Last order", value: address.filters.last, options: LAST_ORDER_OPTIONS },
          { name: "productId", label: "Berry", value: address.filters.productId, options: products.map(({ id, nameEn }) => ({ value: id, label: nameEn })) },
        ]}
        rows={list.data?.items ?? null}
        total={list.data?.total ?? 0}
        page={address.page}
        pageSize={address.pageSize}
        sort={address.sort}
        failure={list.failure}
        onRetry={list.retry}
        onChange={(next) => change(next.sort === undefined ? next : { ...next, sort: nextCustomerSort(next.sort, address.sort) })}
        rowId={({ id }) => id}
        columns={columns}
        phoneHref={duplicates || ending ? undefined : (item) => `/admin/customers/${item.id}`}
        phoneRow={(item) => <span className="ui-customer-phone-row">
          <span className="ui-account-initials" aria-hidden="true">{initials(item.name)}</span>
          <span><span className="ui-customer-name"><strong>{item.name}</strong><LevelBadge level={item.metrics?.level} rule={rule} inRow /></span><small>{contactLine(item)}</small>{foundBy(item)}</span>
          {ending && item.dataEnd ? <DataEndBadge on={item.dataEnd.on} /> : <span><strong>{orderMoney(item.metrics?.totalSpendCents ?? 0)}</strong><small>{duplicates && item.duplicate ? duplicateReason(item.duplicate.reasons) : countOrders(item.metrics?.totalOrders ?? 0)}</small></span>}
        </span>}
        empty={{ ...EMPTY[address.view], action: address.view === "all" ? canEdit && <AdminButton onClick={() => setForm({})}>New customer</AdminButton> : <AdminButton onClick={() => change({ view: "all" })}>All customers</AdminButton> }}
        notice={<>
          {phone && address.view === "all" && canResolveIdentity && waiting > 0 && <button type="button" className="ui-customer-waiting" onClick={() => change({ view: "duplicates" })}><Users aria-hidden="true" /><strong>{waiting === 2 ? "2 profiles may be one person" : `${waiting} profiles may be duplicates`}</strong><ChevronRight aria-hidden="true" /></button>}
          {phone && address.view === "all" && permissions.canRetain && endingCount > 0 && <button type="button" className="ui-customer-waiting" onClick={() => change({ view: "ending" })}><CalendarClock aria-hidden="true" /><strong>{endingCount === 1 ? "The data of 1 customer ends soon" : `The data of ${endingCount} customers ends soon`}</strong><ChevronRight aria-hidden="true" /></button>}
          {!canEdit && <AdminNote kind="information" id="customers-view-only" title="You can look, but not change customers." text={`Ask an admin for the permission “${permissionLabel("customers.write")}”.`} />}
        </>}
        openId={address.open}
        preview={address.open && (comparing && row
          ? <DuplicatePreview key={row.id} customer={row} canResolve={canResolveIdentity} onClose={close} onKept={() => { close(); reload(); }} onJoined={() => { close(); reload(); }} />
          : customer && deciding
            ? <EndingPreview key={customer.id} customer={customer} end={deciding} profile={detail.data} failure={detail.failure} onRetry={detail.retry} rule={rule} products={products} canErase={permissions.canErase} onChanged={() => { close(); reload(); }} onClose={close} />
          : customer && (!duplicates || !row)
            ? <CustomerPreview customer={customer} rule={rule} orders={detail.data?.orders ?? null} failure={detail.failure} onRetry={detail.retry} products={products} permissions={permissions} draft={draft} onDraft={onDraft} onChanged={reload} onEdit={() => setForm({ customer })} onClose={close} />
            : detail.failure && <AdminListPreview id={address.open} title="Customer" onClose={close}>
              <AdminListState icon={<FileQuestion aria-hidden="true" />} title={missing ? "This customer does not exist" : "The customer did not load"} text={missing ? "The profile may have been joined with another one." : formatAdminQueryError(detail.failure, "The customer did not load")}>{missing ? <AdminButton onClick={close}>Back to customers</AdminButton> : <AdminButton kind="main" onClick={detail.retry}>Try again</AdminButton>}</AdminListState>
            </AdminListPreview>)}
      />

      {question && <AdminConfirmDialog open title="Leave without saving?" description="The note you wrote is not saved." confirmLabel="Discard the note" cancelLabel="Keep writing" destructive onCancel={question.onStay} onConfirm={question.onDiscard} />}
      {form && <CustomerForm customer={form.customer} canWriteConsent={permissions.canWriteConsent} onClose={() => setForm(null)} onSaved={(saved) => {
        setForm(null);
        showAdminToast(form.customer ? "Profile saved" : `${saved.name} added`);
        window.dispatchEvent(new Event("metsanilo:customers-updated"));
        if (!form.customer) { if (phone) router.push(`/admin/customers/${saved.id}`); else change({ view: "all", q: "", filters: { last: "", productId: "" }, sort: "", open: saved.id }); }
        reload();
      }} />}
    </main>
  );
}
