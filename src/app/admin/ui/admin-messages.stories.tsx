import type { Meta, StoryObj } from "@storybook/react";
import { useState, type ReactNode } from "react";
import { AdminConnectionBar } from "./admin-connection-bar";
import { AdminButton, AdminButtonLink, AdminField } from "./admin-controls";
import { adminFont } from "./admin-font";
import { AdminNote, AdminToastRegion, showAdminToast } from "./admin-messages";
import { AdminConfirmDialog } from "./primitives";

function Sheet({ children }: { children: ReactNode }) {
  return <><main className={`admin-app ${adminFont.variable}`} style={{ minHeight: "100vh", padding: "var(--ui-space-5)", background: "var(--ui-canvas)", fontFamily: "var(--ui-font), sans-serif", fontSize: "var(--ui-text-body)" }}><div style={{ display: "grid", justifyItems: "start", gap: "var(--ui-space-3)", maxWidth: 720 }}>{children}</div></main><AdminToastRegion className={adminFont.variable} /></>;
}

const meta = { title: "Admin / Messages", parameters: { layout: "fullscreen" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Toast: Story = { render: () => <Sheet>
  <AdminButton onClick={() => showAdminToast("Order confirmed", { href: "/admin/orders", label: "View order" })}>Confirm an order</AdminButton>
  <AdminButton onClick={() => showAdminToast("Blueberry saved")}>Save a product</AdminButton>
</Sheet> };

function NotesExample() {
  const [failed, setFailed] = useState(true);
  return <Sheet>
    <AdminNote kind="information" id="story-information" text="Orders that are open keep the price they were sold at." />
    <AdminNote kind="warning" id="story-warning" text="English visitors see the Finnish text." />
    <AdminNote kind="blocking-warning" title="Set the delivery fee first." text="Then the order can leave." action={<AdminButton size="small">Set delivery fee</AdminButton>} />
    <AdminNote kind="blocking-error" title="Not saved." text="Only 5 L left on 30 December. Choose another day or fewer litres." />
    <AdminNote kind="blocking-error" title="It is not known if this was saved." text="The shop did not answer. Trying again is safe." supportId="story-7f3a" />
    {failed && <AdminNote kind="partial-failure" title="3 confirmed, 1 not." text="R-A65D88C11 was changed by someone else." action={<AdminButtonLink size="small" href="/admin/orders">Open order</AdminButtonLink>} onClose={() => setFailed(false)} />}
  </Sheet>;
}
export const Notes: Story = { render: () => <NotesExample /> };

/** Go offline in the browser's developer tools to see the bar. */
export const Connection: Story = { render: () => <div className={`admin-app ${adminFont.variable}`}><AdminConnectionBar /></div> };

function ConfirmExample({ blocked = false }: { blocked?: boolean }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  return <Sheet>
    <AdminButton onClick={() => setOpen(true)}>Cancel order</AdminButton>
    <AdminConfirmDialog open={open} title="Cancel order R-EE57FDC16?" description="5 L goes back on sale today." confirmLabel="Cancel order" cancelLabel="Keep order" destructive blocked={blocked} onCancel={() => setOpen(false)} onConfirm={async () => { await new Promise((resolve) => setTimeout(resolve, 1500)); setOpen(false); showAdminToast("Order cancelled"); }}>
      {blocked ? <AdminNote kind="blocking-warning" title="Refund the payment first." text="40 € was paid by MobilePay." /> : <AdminField label="Reason">{(control) => <textarea {...control} value={reason} onChange={(event) => setReason(event.target.value)} />}</AdminField>}
    </AdminConfirmDialog>
  </Sheet>;
}
export const Confirmation: Story = { render: () => <ConfirmExample /> };
export const ConfirmationBlocked: Story = { render: () => <ConfirmExample blocked /> };
