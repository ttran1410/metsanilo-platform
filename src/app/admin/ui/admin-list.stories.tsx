import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { CircleCheck, Lock, Truck } from "lucide-react";
import { AdminBadge, AdminButton, AdminButtonLink } from "./admin-controls";
import { adminFont } from "./admin-font";
import { AdminList, AdminListPreview, AdminListState } from "./admin-list";
import { AdminNote } from "./admin-messages";
import { AdminRowActionMenu } from "./admin-row-action-menu";

type Order = { id: string; name: string; berry: string; how: string; price: string };
const names = ["Aino Laine", "Mikko Koski", "Sari Niemi", "Jari Salo", "Helena Ranta", "Olli Virta", "Päivi Mäki", "Timo Lahti"];
const orders: Order[] = Array.from({ length: 31 }, (_, index) => ({ id: `R-${1001 + index}`, name: names[index % names.length], berry: index % 2 ? "Lingonberry 5 L" : "Blueberry 10 L", how: index % 3 ? "Pickup" : "Delivery", price: `${35 + index} €` }));

function ListExample({ state = "rows", viewOnly = false }: { state?: "rows" | "loading" | "empty" | "failed"; viewOnly?: boolean }) {
  const [address, setAddress] = useState({ view: "today", q: "", how: "", page: 1, pageSize: 25, open: "" });
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const found = orders.filter((order) => state !== "empty" && order.name.toLowerCase().includes(address.q.toLowerCase()) && (!address.how || order.how === address.how) && (address.view === "today" || order.how === "Delivery"));
  const open = orders.find(({ id }) => id === address.open);
  return (
    <div className={`admin-app ${adminFont.variable}`}><div className="ui-shell-content" style={{ margin: 0, height: "100dvh" }}>
      <AdminList
        one="order" many="orders"
        views={[{ id: "today", label: "Today", count: state === "rows" ? 31 : undefined }, { id: "delivery", label: "Delivery", count: state === "rows" ? 11 : undefined }]}
        view={address.view}
        search={{ label: "Reference, name or phone", value: address.q }}
        filters={[{ name: "how", label: "Pickup or delivery", value: address.how, options: [{ value: "Pickup", label: "Pickup" }, { value: "Delivery", label: "Delivery" }] }]}
        rows={state === "loading" || state === "failed" ? null : found.slice((address.page - 1) * address.pageSize, address.page * address.pageSize)}
        total={found.length} page={address.page} pageSize={address.pageSize}
        failure={state === "failed" ? { ok: false, status: 500, message: "Failed", correlationId: "support-1" } : null}
        onRetry={() => undefined}
        onChange={({ filters, ...next }) => setAddress((current) => ({ ...current, ...(next.open === undefined && { open: "" }), ...(next.page === undefined && next.open === undefined && { page: 1 }), ...next, ...(filters && { how: filters.how }) }))}
        rowId={({ id }) => id}
        columns={[
          { id: "name", label: "Customer", width: "28%", cell: (order) => <><strong>{order.name}</strong><small>{order.id}</small></> },
          { id: "berry", label: "Berries", cell: (order) => order.berry },
          { id: "how", label: "Handover", cell: (order) => <AdminBadge icon={<Truck aria-hidden="true" />}>{order.how}</AdminBadge> },
          { id: "price", label: "Price", width: "90px", align: "right", cell: (order) => order.price },
        ]}
        phoneRow={(order) => <><span className="ui-list-phone-first"><strong>{order.name}</strong>{order.price}</span><span>{order.berry}, {order.how.toLowerCase()}</span></>}
        empty={{ title: "No orders today", text: "New orders from the shop come here.", action: <AdminButtonLink kind="main" href="/admin/manual-orders">New order</AdminButtonLink> }}
        notice={viewOnly && <AdminNote kind="information" id="story-view-only" title="You can look, but not change orders." text="Ask an admin for the permission “Edit orders”." />}
        selection={viewOnly ? undefined : { ids: selected, onChange: setSelected, label: ({ name }) => name, actions: <AdminButton size="small" icon={<CircleCheck aria-hidden="true" />}>Confirm {selected.size} orders</AdminButton> }}
        openId={address.open}
        preview={open && <AdminListPreview id={open.id} title={open.name} menu={!viewOnly && <AdminRowActionMenu compact="row" label={`More actions for ${open.name}`} items={[{ id: "edit", label: "Edit", onClick: () => undefined }, { id: "cancel", label: "Cancel order", danger: true, onClick: () => undefined }]} />} onClose={() => setAddress((current) => ({ ...current, open: "" }))} actions={!viewOnly && <><AdminButton kind="main">Confirm</AdminButton><AdminButton>Edit</AdminButton></>}><dl><div><dt>Berries</dt><dd>{open.berry}</dd></div><div><dt>Handover</dt><dd>{open.how}</dd></div><div><dt>Price</dt><dd>{open.price}</dd></div></dl></AdminListPreview>}
      />
    </div></div>
  );
}

const meta = { title: "Admin / List", component: ListExample, parameters: { layout: "fullscreen" } } satisfies Meta<typeof ListExample>;
export default meta;
type Story = StoryObj<typeof meta>;
/** Search "Virtanen" to see the state without a match. */
export const Rows: Story = {};
export const Loading: Story = { args: { state: "loading" } };
export const Empty: Story = { args: { state: "empty" } };
export const Failed: Story = { args: { state: "failed" } };
export const ViewOnly: Story = { args: { viewOnly: true } };
export const NoAccess: Story = { render: () => <div className={`admin-app ${adminFont.variable}`}><AdminListState icon={<Lock aria-hidden="true" />} title="You cannot open Users" text="Your role is Staff. Ask an admin if you need this page."><AdminButtonLink kind="main" href="/admin/orders">Go to orders</AdminButtonLink></AdminListState></div> };
