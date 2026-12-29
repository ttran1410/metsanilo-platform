"use client";

import { useId, useState, type ReactNode } from "react";
import { Check, CircleCheck, Copy, ExternalLink, Info, Pencil, Plus, TriangleAlert } from "lucide-react";
import { permissionLabel, type Permission } from "@/lib/permissions";
import { availabilityUrl } from "../../availability/url-state";
import { orderLitres, orderMoney, type ProductLabel } from "../../orders/list/order-presentation";
import { AdminConfirmDialog } from "../../presentation";
import { DayInput } from "../../shared/day-input";
import { AdminBadge, AdminButton, AdminButtonLink, AdminField, AdminIconButton, AdminSelect } from "../../ui/admin-controls";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { AdminRowActionMenu } from "../../ui/admin-row-action-menu";
import { PackageDialog } from "../product-dialogs";
import { colorStyle, notInShop, sellChecks, shopPageOf, type ProductColor, type ProductDetail, type ProductPackage, type SellCheck } from "../product-presentation";
import { deletePackage, offerPackageFirst, productFailure, productsChanged, reorderPackages, type ProductFailure } from "../product-requests";
import type { ProductWorkspaceCapabilities } from "../product-workspace-capabilities";
import type { ProductSection } from "../url-state";
import type { ProductField, ProductFields } from "./product-edits";

export type FieldsForm = {
  values: ProductFields;
  errors: Partial<Record<ProductField, string>>;
  set: (values: Partial<ProductFields>) => void;
  save: () => void;
};

type Needs = Permission | false;

/** One section of the page. The list of sections leads to its heading. */
export function Card({ id, title, aside, needs, children }: { id: ProductSection; title: string; aside?: ReactNode; /** The permission this person lacks to change it. */ needs: Needs; children: ReactNode }) {
  const heading = useId();
  return <section id={`product-${id}`} className="ui-product-card" aria-labelledby={heading}>
    <header><h2 id={heading} tabIndex={-1}>{title}</h2>{aside}</header>
    {needs && <div className="ui-settings-view-only"><Info aria-hidden="true" /><p>You can only read this. To change it you need the permission “{permissionLabel(needs)}”.</p></div>}
    {children}
  </section>;
}

const COLOR_NAMES: Record<ProductColor, string> = { blue: "Blue", red: "Red", pink: "Pink", amber: "Amber", teal: "Teal", green: "Green", brown: "Brown", slate: "Slate" };

/** Another product's colour can still be chosen: two products may share one. */
function ColorField({ productId, value, others, disabled, onChange }: { productId: string; value: ProductColor | null; others: ProductLabel[]; disabled: boolean; onChange: (color: ProductColor) => void }) {
  const name = useId();
  return <fieldset className="ui-product-colors" disabled={disabled}>
    <legend>Colour</legend>
    <p className="ui-field-hint">Marks this berry in lists and charts, also in old orders. Customers do not see it.</p>
    <div>{(Object.keys(COLOR_NAMES) as ProductColor[]).map((color) => {
      const users = others.filter((other) => other.id !== productId && other.color === color).map(({ nameEn }) => nameEn);
      return <label key={color} style={colorStyle(color)}>
        <input type="radio" name={name} value={color} checked={value === color} onChange={() => onChange(color)} />
        <i aria-hidden="true">{value === color && <Check />}</i>
        <span>{COLOR_NAMES[color]}{users.length > 0 && <small>Used by {users.join(", ")}</small>}</span>
      </label>;
    })}</div>
  </fieldset>;
}

export function TextSection({ product, form, products, needs, canEditCopy, canEditProducts }: { product: ProductDetail; form: FieldsForm; products: ProductLabel[]; needs: Needs; canEditCopy: boolean; canEditProducts: boolean }) {
  const { values, errors, set } = form;
  const name = (field: "nameFi" | "nameEn") => <AdminField label="Name" error={errors[field]}>{(control) => <input {...control} name={field} autoComplete="off" lang={field === "nameFi" ? "fi" : "en"} maxLength={120} disabled={!canEditCopy} value={values[field]} onChange={(event) => set({ [field]: event.target.value })} />}</AdminField>;
  const description = (field: "descriptionFi" | "descriptionEn", placeholder: string) => <AdminField label="Description" error={errors[field]}>{(control) => <textarea {...control} name={field} rows={4} lang={field === "descriptionFi" ? "fi" : "en"} maxLength={5000} placeholder={canEditCopy ? placeholder : undefined} disabled={!canEditCopy} value={values[field]} onChange={(event) => set({ [field]: event.target.value })} />}</AdminField>;
  // It fills what is empty and never replaces a translation.
  const copied = { ...(!values.nameEn.trim() && values.nameFi.trim() && { nameEn: values.nameFi }), ...(!values.descriptionEn.trim() && values.descriptionFi.trim() && { descriptionEn: values.descriptionFi }) };
  return <Card id="text" title="Name and text" needs={needs}>
    <form noValidate onSubmit={(event) => { event.preventDefault(); form.save(); }}>
      <div className="ui-product-languages">
        <div role="group" aria-label="Finnish"><header><h3>Finnish</h3></header>{name("nameFi")}{description("descriptionFi", "What a Finnish visitor should know")}</div>
        <div role="group" aria-label="English"><header><h3>English</h3>{canEditCopy && Object.keys(copied).length > 0 && <AdminButton kind="quiet" size="small" icon={<Copy aria-hidden="true" />} onClick={() => set(copied)}>Copy Finnish</AdminButton>}</header>{name("nameEn")}{description("descriptionEn", "What an English visitor should know")}</div>
      </div>
      <ColorField productId={product.product.id} value={values.color} others={products} disabled={!canEditProducts} onChange={(color) => set({ color })} />
      {/* Enter in a field saves only when the form has a submit button. */}
      <button type="submit" hidden />
    </form>
  </Card>;
}

export function PackagesSection({ product: { product, packages }, needs, canEdit }: { product: ProductDetail; needs: Needs; canEdit: boolean }) {
  const [dialog, setDialog] = useState<{ kind: "add" } | { kind: "edit" | "delete"; item: ProductPackage } | null>(null);
  const [failure, setFailure] = useState<ProductFailure | null>(null);
  // The order customers see. The server puts the one offered first in front.
  const rows = [...packages].sort((a, b) => a.sortOrder - b.sortOrder || a.volumeMl - b.volumeMl);
  async function run(action: () => Promise<unknown>, done: string, title: string) {
    setFailure(null);
    try { await action(); showAdminToast(done); } catch (error) { setFailure(productFailure(error, title)); }
    productsChanged();
  }
  function move(index: number, step: -1 | 1) {
    const ids = rows.map(({ id }) => id);
    [ids[index], ids[index + step]] = [ids[index + step], ids[index]];
    void run(() => reorderPackages(product.id, ids), `${rows[index].labelEn} moved`, "The package did not move.");
  }
  return <Card id="packages" title="Packages" needs={needs} aside={canEdit && <AdminButton size="small" icon={<Plus aria-hidden="true" />} onClick={() => setDialog({ kind: "add" })}>Add package</AdminButton>}>
    {failure && <div className="ui-product-note"><AdminNote kind="partial-failure" title={failure.title} text={failure.text} onClose={() => setFailure(null)} /></div>}
    {rows.length === 0 ? <p className="ui-product-empty">No packages yet. Customers cannot order without one.</p> : <table className="ui-product-packages">
      <thead><tr><th scope="col">Package</th><th scope="col">Volume</th><th scope="col">Price</th><th scope="col">Offered first</th>{canEdit && <th scope="col"><span className="sr-only">Actions</span></th>}</tr></thead>
      <tbody>{rows.map((item, index) => {
        const { id, labelEn, labelFi, volumeMl, priceCents, active, isDefault } = item;
        const menu = [
          ...(active && !isDefault ? [{ id: "first", label: "Offer first", onClick: () => void run(() => offerPackageFirst(id), `${labelEn} is offered first`, "Not changed.") }] : []),
          ...(index > 0 ? [{ id: "up", label: "Move up", onClick: () => move(index, -1) }] : []),
          ...(index < rows.length - 1 ? [{ id: "down", label: "Move down", onClick: () => move(index, 1) }] : []),
          ...(!isDefault ? [{ id: "delete", label: "Delete", danger: true, onClick: () => setDialog({ kind: "delete", item }) }] : []),
        ];
        return <tr key={id}>
          <th scope="row"><strong>{labelEn}</strong><small>{labelFi}</small></th>
          <td>{orderLitres(volumeMl)}</td>
          <td><strong>{orderMoney(priceCents)}</strong><small>{orderMoney(Math.round(priceCents * 1000 / volumeMl))}/L</small></td>
          <td>{isDefault ? <AdminBadge icon={<Check aria-hidden="true" />}>Default</AdminBadge> : !active && <span className="ui-product-quiet">Not in use</span>}</td>
          {canEdit && <td><span><AdminIconButton kind="quiet" size="small" label={`Edit ${labelEn}`} icon={<Pencil aria-hidden="true" />} onClick={() => setDialog({ kind: "edit", item })} />{menu.length > 0 && <AdminRowActionMenu compact="row" label={`More actions for ${labelEn}`} items={menu} />}</span></td>}
        </tr>;
      })}</tbody>
    </table>}
    {dialog?.kind === "add" && <PackageDialog productId={product.id} onClose={() => setDialog(null)} />}
    {dialog?.kind === "edit" && <PackageDialog productId={product.id} item={dialog.item} onClose={() => setDialog(null)} />}
    {dialog?.kind === "delete" && <AdminConfirmDialog open title={`Delete ${dialog.item.labelEn}?`} description="This cannot be undone. A package that has orders cannot be deleted; edit it and take it out of use instead." confirmLabel="Delete package" cancelLabel="Keep it" destructive onCancel={() => setDialog(null)} onConfirm={async () => { await run(() => deletePackage(dialog.item.id), `${dialog.item.labelEn} deleted`, `${dialog.item.labelEn} was not deleted.`); setDialog(null); }} />}
  </Card>;
}

/** Only a product without a harvest has its own dates, and only before the shared seasons decide. */
export function SaleDates({ form: { values, errors, set, save }, disabled }: { form: FieldsForm; disabled: boolean }) {
  const day = (field: "availableFrom" | "availableThrough", label: string) => <AdminField label={label} error={errors[field]}>{(control) => <DayInput {...control} name={field} disabled={disabled} value={values[field]} onDay={(value) => set({ [field]: value })} />}</AdminField>;
  return <form className="ui-product-dates" noValidate aria-label="Days of sale" onSubmit={(event) => { event.preventDefault(); save(); }}>
    <h3>Days of sale</h3><p className="ui-field-hint">Used until the product has a harvest.</p>
    <div className="ui-product-pair">{day("availableFrom", "First day")}{day("availableThrough", "Last day")}</div>
    <button type="submit" hidden />
  </form>;
}

export function VisibilitySection({ product, form, needs, canEdit }: { product: ProductDetail; form: FieldsForm; needs: Needs; canEdit: boolean }) {
  const { values, errors, set } = form;
  const check = (field: "showOnReserve" | "showOnHomepage", label: string) => <label className="ui-product-check"><input type="checkbox" name={field} aria-describedby={field === "showOnReserve" ? "staff-only-hint" : undefined} checked={values[field]} disabled={!canEdit} onChange={(event) => set({ [field]: event.target.checked })} /><span>{label}</span></label>;
  return <Card id="visibility" title="Visibility" needs={needs}>
    <form className="ui-product-form" noValidate onSubmit={(event) => { event.preventDefault(); form.save(); }}>
      {!product.product.active && <AdminNote kind="blocking-warning" text="This product is archived, so customers do not see it anywhere." />}
      <div>{check("showOnReserve", "Show on the reservation page")}<p id="staff-only-hint" className="ui-field-hint">When this is off, only staff can take orders for it.</p>{check("showOnHomepage", "Show on the front page")}</div>
      <AdminField label="When it is out of season" help="A hidden product comes back when its next harvest and season are active." hint={notInShop(product) ? `Customers do not see it now. ${notInShop(product)}` : "Customers see it now."}>{(control) => <AdminSelect {...control} name="offSeasonDisplay" disabled={!canEdit} value={values.offSeasonDisplay} onChange={(event) => set({ offSeasonDisplay: event.target.value as ProductFields["offSeasonDisplay"] })}>
        <option value="SHOW">Keep showing it</option><option value="HIDE">Hide it until the next harvest</option>
      </AdminSelect>}</AdminField>
      <div className="ui-product-pair">
        <AdminField label="Code" help="For search and reports. Customers do not see it." error={errors.code}>{(control) => <input {...control} name="code" autoComplete="off" maxLength={40} disabled={!canEdit} value={values.code} onChange={(event) => set({ code: event.target.value })} />}</AdminField>
        <AdminField label="Web name" help="A short name without spaces, kept for web addresses." error={errors.slug}>{(control) => <input {...control} name="slug" autoComplete="off" maxLength={80} disabled={!canEdit} value={values.slug} onChange={(event) => set({ slug: event.target.value })} />}</AdminField>
      </div>
      <button type="submit" hidden />
    </form>
  </Card>;
}

/** What is done and what is missing. A missing text or photo is only advice. */
export function SellCard({ product, today, capabilities, onGo }: { product: ProductDetail; today: string; capabilities: ProductWorkspaceCapabilities; onGo: (section: ProductSection, field?: string) => void }) {
  const { canEditCopy, canEditProducts, canManagePackages, canManageMedia, canManageSeasons, canPlanCapacity } = capabilities;
  const { product: { id, active, showOnReserve, showOnHomepage }, selling, sales, impact } = product;
  const checks = sellChecks(product);
  const blocked = checks.some(({ done, advice }) => !done && !advice);
  const advised = checks.some(({ done, advice }) => !done && advice);
  const shopPage = shopPageOf(product);
  // Otherwise the title already says it.
  const absent = active && (blocked || sales.hiddenOffSeason) && notInShop(product);
  const [title, text] = !active ? ["Archived", "Customers do not see it. Bring it back to sell it again."]
    : blocked ? ["Before you can sell", `${checks.filter(({ done }) => done).length} of ${checks.length} done`]
      : selling ? ["On sale now", "Customers find it in the shop."]
        : sales.state === "PAUSED" ? ["Paused", "Its harvest or season is paused."]
          : !showOnReserve ? showOnHomepage && !sales.hiddenOffSeason ? ["Staff orders only", "Customers see it on the front page, but only staff can take orders for it."] : ["Hidden", "Customers do not see it. Staff can still take orders for it."]
            : sales.state === "UPCOMING" ? ["Ready", "It sells when its harvest starts."]
              : ["Not on sale now", "It has no litres on the days it sells now."];
  // A pause stops staff too, so the card then says only that.
  const staffOnly = active && !blocked && sales.state !== "PAUSED" && !showOnReserve;
  function step(check: SellCheck): ReactNode {
    const go = (label: string) => <AdminButton size="small" aria-label={`${label}: ${check.label}`} onClick={() => onGo(check.section, check.field)}>{label}</AdminButton>;
    if (check.id === "package") return canManagePackages && go("Add");
    if (check.id === "photo") return canManageMedia && go("Add");
    if (check.id === "harvest") return canManageSeasons && go("Plan");
    if (check.id !== "litres") return canEditCopy && go("Write");
    const [window] = sales.windows;
    return canPlanCapacity && window && <AdminButtonLink size="small" aria-label={`Plan: ${check.label}`} href={availabilityUrl({ productId: id, startDate: window.startDate > today ? window.startDate : today, plan: true })}>Plan</AdminButtonLink>;
  }
  return <aside className="ui-product-sell" data-selling={(active && selling && !blocked && !advised) || undefined} aria-label={title}>
    <h2>{title}</h2><p>{text}</p>
    {staffOnly && canEditProducts && <AdminButton size="small" aria-label="Change who can order it" onClick={() => onGo("visibility", "showOnReserve")}>Change</AdminButton>}
    <ul>{checks.map((check) => <li key={check.id} data-done={check.done || undefined}>{check.done ? <CircleCheck aria-hidden="true" /> : <TriangleAlert aria-hidden="true" />}<span>{check.label}<span className="sr-only">{check.done ? ": done" : ": missing"}</span></span>{!check.done && step(check)}</li>)}</ul>
    {active && advised && <p>Texts and a photo are advice. The product also sells without them.</p>}
    {shopPage && <a className="ui-button ui-button-second ui-button-medium" href={shopPage} target="_blank" rel="noreferrer"><ExternalLink aria-hidden="true" />View in shop</a>}
    {absent && <p>Not in the shop. {absent}</p>}
    {impact.openOrders > 0 && <p>{impact.openOrders === 1 ? "1 open order keeps the price it was sold at." : `${impact.openOrders} open orders keep the price they were sold at.`}</p>}
  </aside>;
}
