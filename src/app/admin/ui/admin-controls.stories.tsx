import type { Meta, StoryObj } from "@storybook/react";
import { useState, type ComponentProps, type ReactNode } from "react";
import { CircleCheck, CircleDot, CircleX, Clock, Ellipsis, PackageCheck, Pencil, Phone, Plus, Printer, Repeat, Star, Store, Trash2, Truck, X } from "lucide-react";
import { PhoneField } from "../../phone-field";
import { AdminBadge, AdminButton, AdminButtonLink, AdminField, AdminHelp, AdminIconButton, AdminProductName, AdminSegmented, AdminSelect } from "./admin-controls";
import { adminFont } from "./admin-font";

/** Inside `.admin-app`, so the old admin styles apply here as they do on a real page. */
function Sheet({ children }: { children: ReactNode }) {
  return <main className={`admin-app ${adminFont.variable}`} style={{ minHeight: "100vh", padding: "var(--ui-space-5)", background: "var(--ui-canvas)", color: "var(--ui-ink)", fontFamily: "var(--ui-font), sans-serif", fontSize: "var(--ui-text-body)" }}><div style={{ display: "grid", gap: "var(--ui-space-4)", maxWidth: 1100 }}>{children}</div></main>;
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <div style={{ padding: "var(--ui-space-4)", border: "1px solid var(--ui-line)", borderRadius: "var(--ui-radius-card)", background: "var(--ui-panel)" }}><p style={{ margin: "0 0 var(--ui-space-3)", fontSize: "var(--ui-text-section)", fontWeight: 650 }}>{title}</p><div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--ui-space-3)" }}>{children}</div></div>;
}

const kinds = [["main", "Create order", <Plus key="i" />], ["second", "Edit", <Pencil key="i" />], ["quiet", "Cancel", undefined], ["danger", "Delete order", <Trash2 key="i" />]] as const;

function SaveExample({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  const [saving, setSaving] = useState(false);
  return <AdminButton kind="main" icon={icon} saving={saving} onClick={() => { setSaving(true); setTimeout(() => setSaving(false), 2000); }}>{children}</AdminButton>;
}

function SegmentedExample() {
  const [method, setMethod] = useState<"PICKUP" | "DELIVERY">("PICKUP");
  const [language, setLanguage] = useState<"fi" | "en" | "sv">("fi");
  return <>
    <AdminSegmented label="How the order leaves" value={method} onChange={setMethod} options={[{ value: "PICKUP", label: "Pickup", icon: <Store aria-hidden="true" /> }, { value: "DELIVERY", label: "Delivery", icon: <Truck aria-hidden="true" /> }]} />
    <AdminSegmented label="Language" value={language} onChange={setLanguage} options={[{ value: "fi", label: "Finnish" }, { value: "en", label: "English" }, { value: "sv", label: "Swedish", disabled: true }]} />
  </>;
}

function PhoneExample({ start, ...input }: Omit<ComponentProps<typeof PhoneField>, "value" | "onChange" | "home"> & { start: string }) {
  const [phone, setPhone] = useState(start);
  return <PhoneField {...input} home="FI" value={phone} onChange={setPhone} />;
}

const meta = { title: "Admin / Controls", parameters: { layout: "fullscreen" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Buttons: Story = { render: () => <Sheet>
  <Panel title="Four types">{kinds.map(([kind, label, icon]) => <AdminButton key={kind} kind={kind} icon={icon}>{label}</AdminButton>)}<AdminButtonLink href="/admin/orders" kind="quiet">Open orders</AdminButtonLink></Panel>
  <Panel title="30, 36 and 44 px">{(["small", "medium", "large"] as const).map((size) => <AdminButton key={size} size={size} icon={<Printer />}>Print slip</AdminButton>)}</Panel>
  <Panel title="Saving">{kinds.map(([kind]) => <AdminButton key={kind} kind={kind} saving>Save changes</AdminButton>)}</Panel>
  <Panel title="Nothing to save">{kinds.map(([kind]) => <AdminButton key={kind} kind={kind} disabled>Save changes</AdminButton>)}</Panel>
  <Panel title="Try it: the width stays the same"><SaveExample>Save changes</SaveExample><SaveExample icon={<Plus />}>Add</SaveExample></Panel>
</Sheet> };

export const IconButtons: Story = { render: () => <Sheet>
  <Panel title="Point at one, or move to it with Tab"><AdminIconButton label="Edit" icon={<Pencil />} /><AdminIconButton label="Call" icon={<Phone />} /><AdminIconButton label="Close" kind="quiet" icon={<X />} /><AdminIconButton label="Edit, not available" icon={<Pencil />} disabled /></Panel>
  <Panel title="30, 36 and 44 px">{(["small", "medium", "large"] as const).map((size) => <AdminIconButton key={size} size={size} label="More actions" kind="quiet" icon={<Ellipsis />} />)}</Panel>
</Sheet> };

export const Fields: Story = { render: () => <Sheet><div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "var(--ui-space-4)" }}>
  <AdminField label="Name">{(control) => <input {...control} defaultValue="Aino Laine" />}</AdminField>
  <AdminField label="Email" optional>{(control) => <input {...control} type="email" placeholder="name@example.com" />}</AdminField>
  <AdminField label="Phone" help="Type a phone number or name. A saved customer fills in the rest.">{(control) => <PhoneExample {...control} start="+46701234567" />}</AdminField>
  <AdminField label="Phone, wrong" error="The number is too short. Please check it.">{(control) => <PhoneExample {...control} start="040 555" />}</AdminField>
  <AdminField label="Phone, not available">{(control) => <PhoneExample {...control} disabled start="+358401234567" />}</AdminField>
  <AdminField label="Street" hint="As it is on the door.">{(control) => <input {...control} />}</AdminField>
  <AdminField label="Postcode" error="Enter 5 digits, for example 28100.">{(control) => <input {...control} defaultValue="281" />}</AdminField>
  <AdminField label="Amount" hint="Between 0 and 40 €." error="Enter an amount.">{(control) => <input {...control} />}</AdminField>
  <AdminField label="Order number">{(control) => <input {...control} readOnly value="R-3191D7C10" />}</AdminField>
  <AdminField label="Not available">{(control) => <input {...control} disabled value="–" />}</AdminField>
  <AdminField label="Note">{(control) => <textarea {...control} defaultValue="Rings the bell twice." />}</AdminField>
  <AdminField label="Note, wrong" error="Use at most 500 characters.">{(control) => <textarea {...control} />}</AdminField>
</div></Sheet> };

export const Selects: Story = { render: () => <Sheet><div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "var(--ui-space-4)" }}>
  <AdminField label="Came in by">{(control) => <AdminSelect {...control}><option>Phone</option><option>WhatsApp</option></AdminSelect>}</AdminField>
  <AdminField label="Place" error="Choose a place.">{(control) => <AdminSelect {...control}><option value="">Choose…</option></AdminSelect>}</AdminField>
  <AdminField label="Not available">{(control) => <AdminSelect {...control} disabled><option>Phone</option></AdminSelect>}</AdminField>
</div></Sheet> };

export const Segmented: Story = { render: () => <Sheet><Panel title="One choice of a few"><SegmentedExample /></Panel></Sheet> };

export const Badges: Story = { render: () => <Sheet>
  <Panel title="States"><AdminBadge tone="new" icon={<CircleDot />}>New</AdminBadge><AdminBadge icon={<CircleCheck />}>Confirmed</AdminBadge><AdminBadge tone="good" icon={<PackageCheck />}>Ready</AdminBadge><AdminBadge tone="blocked" icon={<CircleX />}>No-show</AdminBadge><AdminBadge tone="needs" icon={<Clock />}>Unpaid</AdminBadge></Panel>
  <Panel title="Customer levels, for staff only"><AdminBadge tone="vip" icon={<Star />}>VIP</AdminBadge><AdminBadge icon={<Repeat />}>Regular</AdminBadge></Panel>
  <Panel title="Products"><AdminProductName color="blue">Blueberry</AdminProductName><AdminProductName color="red">Lingonberry</AdminProductName><AdminProductName color="pink">Raspberry</AdminProductName><AdminProductName color="amber">Cloudberry</AdminProductName><AdminProductName color="teal">Strawberry</AdminProductName><AdminProductName color="green">Gooseberry</AdminProductName><AdminProductName color="brown">Rose hip</AdminProductName><AdminProductName color="slate">Crowberry</AdminProductName><AdminProductName color={null}>No colour yet</AdminProductName></Panel>
</Sheet> };

export const Tooltip: Story = { render: () => <Sheet>
  <Panel title="Explains a word"><span>Litres left</span><AdminHelp about="litres left" text="Capacity for the day, minus what is already reserved." /></Panel>
  <div style={{ overflow: "auto", height: 60 }}><Panel title="Inside a scrolling box"><AdminHelp about="this box" text="The box does not cut this text off, and it stays inside the window." /></Panel></div>
</Sheet> };
