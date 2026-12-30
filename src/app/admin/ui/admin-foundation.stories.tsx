import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { adminFont } from "./admin-font";
import { AdminCard, AdminConfirmDialog, AdminDataTable, AdminFeedback, AdminPermissionGate, AdminTimeline } from "../presentation";

function FoundationGallery({ dialog = false }: { dialog?: boolean }) {
  const [dialogOpen, setDialogOpen] = useState(dialog);
  return (
    <main className={`admin-app admin-foundation-story ${adminFont.variable}`}>
      <button className="btn" type="button" onClick={() => setDialogOpen(true)}>Open confirmation</button>

      <section className="admin-story-grid" aria-label="Foundation components">
        <AdminCard className="admin-story-card admin-story-card-wide">
          <div className="admin-story-card-heading"><h2>Records</h2></div>
          <AdminDataTable caption="Example order records"><thead><tr><th>Order</th><th>Customer</th><th>Value</th></tr></thead><tbody><tr><td><strong className="ops-tabular">MN-1042</strong></td><td>Liisa Korhonen</td><td className="ops-tabular">€42.00</td></tr><tr><td><strong className="ops-tabular">MN-1043</strong></td><td>Oskari Niemi</td><td className="ops-tabular">€68.00</td></tr></tbody></AdminDataTable>
        </AdminCard>

        <AdminCard className="admin-story-card">
          <div className="admin-story-card-heading"><h2>Feedback</h2></div>
          <div className="admin-story-stack"><AdminFeedback tone="error">The selected order is out of date. Refresh before saving.</AdminFeedback></div>
        </AdminCard>

        <AdminCard className="admin-story-card">
          <div className="admin-story-card-heading"><h2>Permission and history</h2></div>
          <AdminPermissionGate allowed={false} fallback={<AdminFeedback tone="warning">You can view this queue, but you cannot change its status.</AdminFeedback>}><button className="btn" type="button">Hidden action</button></AdminPermissionGate>
          <AdminTimeline events={[{ id: "1", title: "Order confirmed", actor: "Tuan Huynh", at: "2026-08-20T09:42:00+03:00", detail: "Customer notified by WhatsApp." }]} />
        </AdminCard>
      </section>

      <AdminConfirmDialog open={dialogOpen} title="Freeze tomorrow’s capacity?" description="This is a review-only confirmation surface. The real module supplies the mutation and reason fields." confirmLabel="Freeze capacity" onCancel={() => setDialogOpen(false)} onConfirm={() => setDialogOpen(false)} />
    </main>
  );
}

const meta = { title: "Admin / Foundation", component: FoundationGallery, parameters: { layout: "fullscreen" } } satisfies Meta<typeof FoundationGallery>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Gallery: Story = { args: { dialog: false } };
export const ConfirmationOpen: Story = { args: { dialog: true } };
