"use client";

import type { InputHTMLAttributes, ReactNode } from "react";
import { ExternalLink, Image as ImageIcon, MapPin, Palette, Plus, Trash2 } from "lucide-react";
import { mapLink } from "@/lib/map-link";
import { paymentText } from "@/domain/payment-method-names";
import { REFUND_WINDOW_DAYS } from "@/domain/refund-window";
import { BROWSER_STORAGE } from "@/lib/browser-storage";
import { permissionLabel } from "@/lib/permissions";
import { PhoneField } from "../../phone-field";
import { methodName } from "../orders/detail/payment-method-names";
import { AdminBadge, AdminButton, AdminButtonLink, AdminField, AdminIconButton, AdminSelect } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { AnswerHoursFields } from "./answer-hours";
import { fieldId, isCoreSource, isDefaultPlace, rowKey, setDefaultPlace, type Place, type SettingsPart, type SettingsRows, type SettingsState, type Source } from "./settings-model";

export type SettingsForm = {
  state: SettingsState;
  errors: Record<string, string>;
  phone: boolean;
  canEdit: (part: SettingsPart) => boolean;
  /** Shows these rows in the draft of the part. */
  setRows: <Part extends SettingsPart>(part: Part, rows: SettingsRows[Part][]) => void;
};
type FieldsOf<Row, Value> = Extract<{ [Name in keyof Row]: Row[Name] extends Value ? Name : never }[keyof Row], string>;
type FieldProps<Part extends SettingsPart> = { form: SettingsForm; part: Part; row: SettingsRows[Part] };

export function change<Part extends SettingsPart>({ form, part, row }: FieldProps<Part>, values: Partial<SettingsRows[Part]>) {
  const rows = form.state.draft[part] as SettingsRows[Part][];
  form.setRows(part, rows.map((other) => rowKey(part, other) === rowKey(part, row) ? { ...other, ...values } : other));
}

export function TextField<Part extends SettingsPart>({ form, part, row, field, label, help, hint, optional, ...input }: FieldProps<Part> & { field: FieldsOf<SettingsRows[Part], string>; label: string; help?: string; hint?: string; optional?: boolean } & Omit<InputHTMLAttributes<HTMLInputElement>, "form">) {
  return <AdminField label={label} help={help} hint={hint} optional={optional} error={form.errors[fieldId(part, rowKey(part, row), field)]}>{(control) => <input autoComplete="off" {...input} {...control} value={row[field] as string} disabled={!form.canEdit(part)} onChange={(event) => change({ form, part, row }, { [field]: event.target.value } as Partial<SettingsRows[Part]>)} />}</AdminField>;
}

function Check<Part extends SettingsPart>({ form, part, row, field, children }: FieldProps<Part> & { field: FieldsOf<SettingsRows[Part], boolean>; children: ReactNode }) {
  return <label className="ui-settings-check"><input type="checkbox" checked={row[field] as boolean} disabled={!form.canEdit(part)} onChange={(event) => change({ form, part, row }, { [field]: event.target.checked } as Partial<SettingsRows[Part]>)} /><span>{children}</span></label>;
}

/** Turns a record on or off, with its delete button beside it. */
function InUse<Part extends SettingsPart>({ children, ...at }: FieldProps<Part> & { field: FieldsOf<SettingsRows[Part], boolean>; children?: ReactNode }) {
  return <div className="ui-settings-line"><Check {...at}>In use</Check>{children}</div>;
}

/** What it is on the left, its fields on the right. */
export function Block({ title, mark, help, aside, wide = false, children }: { title: string; /** Before the title, such as a berry's colour. */ mark?: ReactNode; help?: string; aside?: ReactNode; /** One field on each line. */ wide?: boolean; children: ReactNode }) {
  return <section aria-label={title}><header><h2>{mark}{title}</h2>{help && <p>{help}</p>}{aside}</header><div className={wide ? "ui-settings-fields ui-settings-stack" : "ui-settings-fields"}>{children}</div></section>;
}

const PAUSE_HELP = "Turn off to pause orders from the web shop. Staff can still enter orders.";

export function ShopDetails({ form, location }: { form: SettingsForm; location: ReactNode }) {
  const row = form.state.draft.shop![0];
  const at = { form, part: "shop" as const, row };
  const name = <Block key="name" title="Name" help="Shown in the shop and on messages."><TextField {...at} field="nameFi" label="Finnish" /><TextField {...at} field="nameEn" label="English" /></Block>;
  const business = <Block key="business" title="Business" help="The company behind the shop."><TextField {...at} field="businessName" label="Legal name" placeholder="Metsänilo Tmi" /><TextField {...at} field="businessId" label="Business ID" help="Y-tunnus: seven digits, a dash and a check digit." placeholder="1234567-1" /></Block>;
  const contact = <Block key="contact" title="Contact" help="How customers reach you."><AdminField label="Phone" error={form.errors[fieldId("shop", "shop", "phone")]}>{(control) => <PhoneField {...control} home={form.state.saved.shop![0].country} autoComplete="off" maxLength={40} value={row.phone} disabled={!form.canEdit("shop")} onChange={(phone) => change(at, { phone })} />}</AdminField><TextField {...at} field="email" label="Email" type="email" /><TextField {...at} field="hours" label="Hours" /></Block>;
  // A phone has the switch on the list of sections.
  return <>{form.phone ? [contact, location, name, business] : [name, business, contact, location]}{!form.phone && <Block title="Taking orders" help={PAUSE_HELP}><Check {...at} field="active">The web shop takes orders</Check></Block>}</>;
}

export function TakingOrdersSwitch({ form }: { form: SettingsForm }) {
  const row = form.state.draft.shop![0];
  return <label className="ui-settings-switch"><span><strong>The web shop takes orders</strong><small>{PAUSE_HELP}</small></span><input type="checkbox" role="switch" checked={row.active} disabled={!form.canEdit("shop")} onChange={(event) => change({ form, part: "shop", row }, { active: event.target.checked })} /></label>;
}

export const PLACE_KINDS: Record<Place["type"], string> = { PICKUP: "Pickup place", DELIVERY_ORIGIN: "Start of deliveries" };

export function Places({ form, onAdd, onDelete }: { form: SettingsForm; onAdd: () => void; onDelete: (place: Place) => void }) {
  const canEdit = form.canEdit("places");
  const places = form.state.draft.places!;
  return <>
    {places.map((row) => {
      const at = { form, part: "places" as const, row };
      const before = form.state.saved.places!.find(({ id }) => id === row.id)!;
      const isDefault = isDefaultPlace(form.state, row);
      return <Block key={row.id} title={before.nameEn} help={PLACE_KINDS[before.type]} aside={<>{before.isDefault && <AdminBadge icon={<MapPin aria-hidden="true" />}>Default</AdminBadge>}<InUse {...at} field="active">{canEdit && !before.isDefault && <AdminIconButton size="small" kind="quiet" label={`Delete ${before.nameEn}`} icon={<Trash2 aria-hidden="true" />} onClick={() => onDelete(before)} />}</InUse></>}>
        <TextField {...at} field="nameFi" label="Name in Finnish" /><TextField {...at} field="nameEn" label="Name in English" />
        <TextField {...at} field="address" label="Address" />
        <AdminField label="Kind">{(control) => <AdminSelect {...control} value={row.type} disabled={!canEdit} onChange={(event) => change(at, { type: event.target.value as Place["type"] })}>{Object.entries(PLACE_KINDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</AdminSelect>}</AdminField>
        <TextField {...at} field="instructionsFi" label="Finnish directions" optional /><TextField {...at} field="instructionsEn" label="English directions" optional />
        <div className="ui-settings-line">
          <label className="ui-settings-check"><input type="checkbox" checked={isDefault} disabled={!canEdit} onChange={(event) => form.setRows("places", setDefaultPlace(form.state, row, event.target.checked))} /><span>{row.type === "PICKUP" ? "The place customers see" : "The place deliveries start from"}</span></label>
          <a className="ui-button ui-button-quiet ui-button-small" href={mapLink(row.address)} target="_blank" rel="noreferrer">Open map<ExternalLink aria-hidden="true" /></a>
        </div>
      </Block>;
    })}
    {places.length === 0 && <p className="ui-settings-empty">There are no places yet. Customers see the address the shop started with.</p>}
    {canEdit && <footer><AdminButton icon={<Plus aria-hidden="true" />} onClick={onAdd}>Add a place</AdminButton></footer>}
  </>;
}

export function PaymentMethods({ form }: { form: SettingsForm }) {
  const methods = form.state.draft.methods!;
  // As the boxes are ticked now, so staff see what customers will read before they save.
  const inUse = methods.filter(({ enabled }) => enabled).map(({ method }) => method);
  return <>
    <Block title="What customers read" help="Made from the ways in use below. The chatbot, How it works, the confirmation and the reservation page all say the same.">
      <p className="ui-settings-reads" lang="fi">{paymentText(inUse, "fi")}</p><p className="ui-settings-reads" lang="en">{paymentText(inUse, "en")}</p>
    </Block>
    {methods.map((row) => {
      const at = { form, part: "methods" as const, row };
      return <Block key={row.method} title={methodName(row.method)} help={row.method === "OTHER" ? "For staff only. Customers do not read about it." : undefined} aside={<InUse {...at} field="enabled" />}>
        <TextField {...at} field="instructionsFi" label="Finnish note to customers" optional /><TextField {...at} field="instructionsEn" label="English note to customers" optional />
      </Block>;
    })}
  </>;
}

export function OrderSources({ form, onAdd, onDelete }: { form: SettingsForm; onAdd: () => void; onDelete: (source: Source) => void }) {
  const canEdit = form.canEdit("sources");
  return <>
    {form.state.draft.sources!.map((row) => {
      const at = { form, part: "sources" as const, row };
      const before = form.state.saved.sources!.find(({ id }) => id === row.id)!;
      return <Block key={row.id} title={before.labelEn} aside={<InUse {...at} field="active">{canEdit && !isCoreSource(before) && <AdminIconButton size="small" kind="quiet" label={`Delete ${before.labelEn}`} icon={<Trash2 aria-hidden="true" />} onClick={() => onDelete(before)} />}</InUse>}>
        <div className="ui-settings-source">
          <TextField {...at} field="labelFi" label="Name in Finnish" /><TextField {...at} field="labelEn" label="Name in English" />
          {isCoreSource(before)
            ? <AdminField label="Code" help="The web shop needs this code, so it cannot change.">{(control) => <input {...control} value={row.key} readOnly />}</AdminField>
            : <TextField {...at} field="key" label="Code" help="Orders keep this code. Capital letters, digits and _." />}
          <AdminField label="Order" help="The place in lists. The smallest number comes first." error={form.errors[fieldId("sources", row.id, "sortOrder")]}>{(control) => <input {...control} type="number" min={0} value={Number.isNaN(row.sortOrder) ? "" : row.sortOrder} disabled={!canEdit} onChange={(event) => change(at, { sortOrder: event.target.valueAsNumber })} />}</AdminField>
        </div>
      </Block>;
    })}
    {canEdit && <footer><AdminButton icon={<Plus aria-hidden="true" />} onClick={onAdd}>Add a source</AdminButton></footer>}
  </>;
}

export function WebsiteChat({ form, canReadInbox }: { form: SettingsForm; canReadInbox: boolean }) {
  const at = { form, part: "shop" as const, row: form.state.draft.shop![0] };
  const wrongPromise = (["chatPromiseFi", "chatPromiseEn", "answerHours"] as const).some((field) => form.errors[fieldId("shop", "shop", field)]);
  return <>
    <Block title="Chat on the website" help="Turn off to hide “Ask us” from every page at once. The Classic look never shows it.">
      <Check {...at} field="chatEnabled">Show the chat on the website</Check>
    </Block>
    {at.row.chatEnabled && <Block title="Messages to staff" help="They come to the Inbox. After you turn this off, you can still answer the customers who have written.">
      <Check {...at} field="chatStaffEnabled">Customers can write to staff</Check>
    </Block>}
    {at.row.chatEnabled && <Block title="Reservations in the chat" help="You confirm them like other website orders. The reservation page stays.">
      <Check {...at} field="chatOrdersEnabled">Customers can reserve in the chat</Check>
    </Block>}
    {/* From the tick on, before it is saved, so that nobody reads a promise that staff could not check. A wrong one stays in view. */}
    {((at.row.chatEnabled && at.row.chatStaffEnabled) || wrongPromise) && <Block title="When we answer" help="The customer sees this before and after writing to staff.">
      <TextField {...at} field="chatPromiseFi" label="Finnish" lang="fi" maxLength={120} /><TextField {...at} field="chatPromiseEn" label="English" lang="en" maxLength={120} />
      <AnswerHoursFields form={form} />
    </Block>}
    {/* Also while the chat is off, so the answers can be checked before customers see them. */}
    {canReadInbox && <Block title="Bot answers" help="What the bot says about berries, prices and pickup.">
      <AdminButtonLink href="/admin/inbox/bot-answers">Open bot answers</AdminButtonLink>
    </Block>}
  </>;
}

export function Limits({ form }: { form: SettingsForm }) {
  const row = form.state.draft.shop![0];
  const at = { form, part: "shop" as const, row };
  return <>
    <Block title="Orders for today" help="Later days stay open. By the shop's clock.">
      <Check {...at} field="sameDayCutoffEnabled">Stop taking orders for today at a set time</Check>
      {row.sameDayCutoffEnabled && <TextField {...at} field="sameDayCutoffTime" label="Last time" type="time" />}
    </Block>
    <Block title="Refunds" help="How long after pickup or delivery.">
      <AdminField label="Refund window" help={`It ends at 23.59 on the last day. The day of the handover does not count. After it, a refund needs the permission "${permissionLabel("orders.refund.override")}" and a reason.`}>{(control) => <AdminSelect {...control} value={row.refundWindowDays} disabled={!form.canEdit("shop")} onChange={(event) => change(at, { refundWindowDays: Number(event.target.value) })}>{REFUND_WINDOW_DAYS.map((days) => <option key={days} value={days}>{days === 0 ? "No limit" : days === 1 ? "1 day" : `${days} days`}</option>)}</AdminSelect>}</AdminField>
    </Block>
  </>;
}

export function StorefrontPages({ form, canReadMedia, canManageTheme }: { form: SettingsForm; canReadMedia: boolean; canManageTheme: boolean }) {
  const at = { form, part: "shop" as const, row: form.state.draft.shop![0] };
  return <>
    <Block title="Pages" help="A page that is off has no links in the shop and cannot be opened.">
      <div className="ui-settings-checks"><Check {...at} field="howItWorksVisible">How it works</Check><Check {...at} field="reviewsVisible">Reviews</Check><Check {...at} field="aboutUsVisible">About us</Check><Check {...at} field="pickersVisible">Become a picker</Check><Check {...at} field="waitingListVisible">Waiting list</Check></div>
      {form.state.saved.shop?.[0]?.pickersVisible && !at.row.pickersVisible && <div className="ui-settings-wide"><AdminNote kind="information" id="settings-pickers-off" text="Nobody can sign up in the shop while “Become a picker” is off. Your team keeps its own pages, trips and money." /></div>}
      {form.state.saved.shop?.[0]?.waitingListVisible && !at.row.waitingListVisible && <div className="ui-settings-wide"><AdminNote kind="information" id="settings-waiting-list-off" text="While “Waiting list” is off, full days in the shop offer no waiting list, and nobody can join from the shop. Everybody already on the list stays under Orders, Waiting list, and staff can still add people who call or write. The Classic look never shows it." /></div>}
    </Block>
    <Block title="Customer’s order page" help="Every new order then gets a private link, also one that staff make. Older orders get one when you write to the customer. The page is in no menu.">
      <div className="ui-settings-checks"><Check {...at} field="orderPageVisible">Customers can follow their order</Check></div>
      {form.state.saved.shop?.[0]?.orderPageVisible && !at.row.orderPageVisible && <div className="ui-settings-wide"><AdminNote kind="information" id="settings-order-page-off" text="While this is off, the links that customers have say “This link does not work” and show the shop’s phone number. Nothing is deleted: turn it on again, and every link works again." /></div>}
    </Block>
    {(canReadMedia || canManageTheme) && <Block title="Look" help="These have their own pages.">
      <div className="ui-settings-line">
        {canReadMedia && <AdminButtonLink href="/admin/media" icon={<ImageIcon aria-hidden="true" />}>Photos</AdminButtonLink>}
        {canManageTheme && <AdminButtonLink href="/admin/theme" icon={<Palette aria-hidden="true" />}>Look and theme</AdminButtonLink>}
      </div>
    </Block>}
    <Block title="Stored in browsers" help="Customers read this on the Cookies page.">
      {([["customer", "Customers: nothing until they write to staff in the chat. Then:"], ["staff", "Staff who sign in:"]] as const).map(([group, title]) => <div key={group} className="ui-settings-wide"><p>{title}</p><ul className="ui-settings-stored">{BROWSER_STORAGE.filter(({ who }) => who === group).map(({ key, kind, purpose, time }) => <li key={key}><b>{purpose.en}</b><small>{kind === "cookie" ? "Cookie" : "Browser storage"} {key}. {time.en.replace(/\.$/, "")}.</small></li>)}</ul></div>)}
      <div className="ui-settings-line"><AdminButtonLink href="/en/cookies" target="_blank" icon={<ExternalLink aria-hidden="true" />}>Open the Cookies page</AdminButtonLink></div>
    </Block>
    <Block title="Visits" help="Counts how many times shop pages are opened. Nothing is stored about the person.">
      <div className="ui-settings-checks"><Check {...at} field="visitCountingEnabled">Count visits</Check></div>
    </Block>
  </>;
}
