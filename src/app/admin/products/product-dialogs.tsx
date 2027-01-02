"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import { permissionLabel } from "@/lib/permissions";
import { litresText, parseLitres } from "../availability/day-model";
import { euroText, parseEuros } from "../orders/detail/order-facts";
import { AdminConfirmDialog, AdminDialog } from "../presentation";
import { AdminButton, AdminField } from "../ui/admin-controls";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import type { ProductDetail, ProductItem, ProductPackage } from "./product-presentation";
import { conflictText, createPackage, createProduct, deleteProduct, loadProduct, productFailure, productsChanged, savePackage, setProductActive, type PackageValues, type ProductFailure } from "./product-requests";

type PackageDraft = { labelFi: string; labelEn: string; litres: string; price: string };
type Errors = Record<string, string | undefined>;
const packageDraft = (item?: ProductPackage): PackageDraft => ({ labelFi: item?.labelFi ?? "", labelEn: item?.labelEn ?? "", litres: item ? litresText(item.volumeMl) : "", price: item ? euroText(item.priceCents) : "" });
const packageValues = ({ labelFi, labelEn, litres, price }: PackageDraft): PackageValues => ({ labelFi: labelFi.trim(), labelEn: labelEn.trim(), volumeMl: parseLitres(litres) ?? 0, priceCents: parseEuros(price) ?? 0 });

/** A package saved at 0 € before the rule may keep its price (#1504). */
function wrongPackage({ labelFi, labelEn, litres, price }: PackageDraft, savedPriceCents?: number): Errors {
  const cents = parseEuros(price);
  return {
    ...(!labelFi.trim() && { labelFi: "Write the package in Finnish, such as 5 litraa." }),
    ...(!labelEn.trim() && { labelEn: "Write the package in English, such as 5 litres." }),
    ...(!parseLitres(litres) && { litres: "Write the litres, such as 5 or 2,5." }),
    ...(cents === null && { price: "Write a price, such as 45 or 45,50." }),
    ...(cents === 0 && savedPriceCents !== 0 && { price: "The price must be more than 0 €." }),
  };
}
/** The server calls two of the fields something else. */
const ownFields = ({ volumeMl, priceCents, ...fields }: Record<string, string>): Errors => ({ ...fields, ...(volumeMl && { litres: volumeMl }), ...(priceCents && { price: priceCents }) });
const countFields = (errors: Errors) => { const count = Object.keys(errors).length; return `Fix ${count} ${count === 1 ? "field" : "fields"}.`; };

type TextProps = { name: string; label: string; value: string; error?: string; onType: (value: string) => void } & Pick<ComponentProps<"input">, "placeholder" | "inputMode" | "maxLength">;
const Text = ({ label, error, onType, ...input }: TextProps) => <AdminField label={label} error={error}>{(control) => <input autoComplete="off" {...input} {...control} onChange={(event) => onType(event.target.value)} />}</AdminField>;

function PackageFields({ draft, errors, onChange }: { draft: PackageDraft; errors: Errors; onChange: (values: Partial<PackageDraft>) => void }) {
  return <div className="ui-product-pair">
    <Text name="labelFi" label="Package in Finnish" placeholder="5 litraa" maxLength={120} value={draft.labelFi} error={errors.labelFi} onType={(labelFi) => onChange({ labelFi })} />
    <Text name="labelEn" label="Package in English" placeholder="5 litres" maxLength={120} value={draft.labelEn} error={errors.labelEn} onType={(labelEn) => onChange({ labelEn })} />
    <Text name="litres" label="Litres" inputMode="decimal" placeholder="5" value={draft.litres} error={errors.litres} onType={(litres) => onChange({ litres })} />
    <Text name="price" label="Price €" inputMode="decimal" placeholder="45" value={draft.price} error={errors.price} onType={(price) => onChange({ price })} />
  </div>;
}

/** Fields of a dialog: a corrected field loses its message at once, and a refusal moves the focus to the first wrong one. */
function useDialogForm<Draft extends object>(initial: Draft, wrong: (draft: Draft) => Errors) {
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<Errors>({});
  const fields = useRef<HTMLDivElement>(null);
  function set(values: Partial<Draft>) {
    const next = { ...draft, ...values };
    setDraft(next);
    if (Object.keys(errors).length > 0) setErrors(wrong(next));
  }
  function refuse(found: Errors) {
    setErrors(found);
    setTimeout(() => fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  }
  return { draft, setDraft, set, errors, setErrors, refuse, fields };
}

/** Only what is needed to begin. The rest is written on the product's own page. */
export function NewProductDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (created: ProductItem) => void }) {
  const wrong = (draft: PackageDraft & { nameFi: string; nameEn: string }): Errors => ({
    ...(!draft.nameFi.trim() && { nameFi: "Write the name in Finnish." }), ...(!draft.nameEn.trim() && { nameEn: "Write the name in English." }), ...wrongPackage(draft),
  });
  const { draft, set, errors, setErrors, refuse, fields } = useDialogForm({ nameFi: "", nameEn: "", ...packageDraft() }, wrong);
  const [failure, setFailure] = useState<ProductFailure | null>(null);
  const [saving, setSaving] = useState(false);
  const wrongCount = Object.keys(errors).length;

  async function submit() {
    setFailure(null);
    const found = wrong(draft);
    if (Object.keys(found).length > 0) return refuse(found);
    setErrors({});
    setSaving(true);
    try {
      onCreated(await createProduct({ nameFi: draft.nameFi.trim(), nameEn: draft.nameEn.trim() }, packageValues(draft)));
    } catch (error) {
      const refused = productFailure(error, "Not created.");
      if (refused.fields) refuse(ownFields(refused.fields)); else setFailure(refused.unknown ? { ...refused, text: "It is not known if the product was created. Look for it in the list before you try again." } : refused);
      setSaving(false);
    }
  }
  return (
    <AdminDialog title="New product" description="You add the texts, a photo and the harvest next." busy={saving} onClose={onClose} onSubmit={() => void submit()} actions={<AdminButton type="submit" kind="main" saving={saving}>Create product</AdminButton>}>
      {failure ? <AdminNote kind="blocking-error" title={failure.title} text={failure.text} /> : wrongCount > 0 && <AdminNote kind="blocking-error" title="Not created." text={countFields(errors)} />}
      <div ref={fields} className="ui-product-form">
        <div className="ui-product-pair">
          <Text name="nameFi" label="Name in Finnish" placeholder="Mansikka" maxLength={120} value={draft.nameFi} error={errors.nameFi} onType={(nameFi) => set({ nameFi })} />
          <Text name="nameEn" label="Name in English" placeholder="Strawberry" maxLength={120} value={draft.nameEn} error={errors.nameEn} onType={(nameEn) => set({ nameEn })} />
        </div>
        <h3>First package</h3>
        <PackageFields draft={draft} errors={errors} onChange={set} />
      </div>
    </AdminDialog>
  );
}

const PACKAGE_LABELS: Record<string, string> = { labelFi: "the package in Finnish", labelEn: "the package in English", volumeMl: "the litres", priceCents: "the price", active: "if it is in use" };

/** A new package, or one to change. It saves by itself, apart from the page's own changes. */
export function PackageDialog({ productId, item, onClose }: { productId: string; item?: ProductPackage; onClose: () => void }) {
  // The package as it was read, to know what was changed here.
  const [base, setBase] = useState(item);
  const wrong = (typed: PackageDraft) => wrongPackage(typed, base?.priceCents);
  const { draft, setDraft, set, errors, setErrors, refuse, fields } = useDialogForm<PackageDraft & { active: boolean }>({ ...packageDraft(item), active: item?.active ?? true }, wrong);
  const [failure, setFailure] = useState<{ title: string; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  /** A colleague changed the same field: it shows what they saved, and the other fields keep what was typed here. */
  async function takeLatest(refused: ProductFailure) {
    const latest = await loadProduct(productId).catch(() => null);
    const now = latest?.packages.find(({ id }) => id === base!.id);
    if (!now) return setFailure({ title: "Not saved.", text: latest ? "Somebody deleted this package." : refused.text });
    const [before, after] = [{ ...packageDraft(base), active: base!.active }, { ...packageDraft(now), active: now.active }];
    const theirs = (field: keyof typeof draft) => before[field] !== after[field] || draft[field] === before[field];
    setDraft((typed) => Object.fromEntries(Object.entries(typed).map(([field, value]) => [field, theirs(field as keyof typeof draft) ? after[field as keyof typeof draft] : value])) as typeof draft);
    setBase(now);
    setFailure({ title: "Not saved yet.", text: `${conflictText(refused.conflict!, PACKAGE_LABELS)} The form shows it now. Check it and save again.` });
  }

  async function submit() {
    setFailure(null);
    const found = wrong(draft);
    if (Object.keys(found).length > 0) return refuse(found);
    setErrors({});
    const values: Record<string, unknown> = { ...packageValues(draft), ...(base && { active: draft.active }) };
    const changed = base ? Object.keys(values).filter((field) => values[field] !== base[field as keyof ProductPackage]) : [];
    if (base && changed.length === 0) return onClose();
    setSaving(true);
    try {
      if (base) await savePackage(base.id, Object.fromEntries(changed.map((field) => [field, values[field]])), Object.fromEntries(changed.map((field) => [field, base[field as keyof ProductPackage]])));
      else await createPackage(productId, packageValues(draft));
      showAdminToast(`${draft.labelEn.trim()} ${base ? "saved" : "added"}`);
      productsChanged();
      return onClose();
    } catch (error) {
      const refused = productFailure(error, "Not saved.");
      if (refused.conflict) await takeLatest(refused);
      else if (refused.fields) refuse(ownFields(refused.fields));
      else { setFailure(refused); if (refused.unknown) productsChanged(); }
    }
    setSaving(false);
  }
  return (
    <AdminDialog title={item ? `Edit ${item.labelEn}` : "Add a package"} description={item ? "Orders keep the price they were sold at." : undefined} busy={saving} onClose={onClose} onSubmit={() => void submit()} actions={<AdminButton type="submit" kind="main" saving={saving}>{item ? "Save package" : "Add package"}</AdminButton>}>
      {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
      <div ref={fields} className="ui-product-form">
        <PackageFields draft={draft} errors={errors} onChange={set} />
        {base && <div>
          <label className="ui-product-check"><input type="checkbox" checked={draft.active} disabled={base.isDefault} onChange={(event) => set({ active: event.target.checked })} /><span>Customers can choose it</span></label>
          {base.isDefault && <p className="ui-field-hint">This package is offered first. Offer another one first to take it out of use.</p>}
        </div>}
      </div>
    </AdminDialog>
  );
}

type Impact = ProductDetail["impact"];
function usedBy({ orders, harvests, plannedDays, photos, reviews, waitingPlaces, pickingTrips, berryPurchases }: Impact) {
  const parts = ([[orders, "order", "orders"], [harvests, "harvest", "harvests"], [reviews, "review", "reviews"], [plannedDays, "planned day", "planned days"], [photos, "photo", "photos"], [waitingPlaces, "place in line", "places in line"], [pickingTrips, "picking trip", "picking trips"], [berryPurchases, "purchase from a picker", "purchases from pickers"]] as const).filter(([count]) => count > 0).map(([count, one, many]) => `${count} ${count === 1 ? one : many}`);
  if (parts.length === 0) return null;
  const total = orders + harvests + plannedDays + photos + reviews + waitingPlaces + pickingTrips + berryPurchases;
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return `${list} ${total === 1 ? "uses" : "use"} it. ${orders + harvests + reviews + pickingTrips + berryPurchases > 0 ? `Deleting it would break ${total === 1 ? "its" : "their"} history.` : "They would be lost."}`;
}

/** Asks what uses the product first, and offers to archive a product that is in use. */
export function DeleteProductDialog({ item, canArchive, onClose, onArchive, onDeleted }: { item: ProductItem; canArchive: boolean; onClose: () => void; onArchive: () => Promise<unknown>; onDeleted: () => void }) {
  const { product: { id, nameEn, active }, selling } = item;
  const [impact, setImpact] = useState<Impact | null>(null);
  const [peopleWaiting, setPeopleWaiting] = useState<number | null>(0);
  const [failure, setFailure] = useState<ProductFailure | null>(null);
  useEffect(() => {
    let open = true;
    loadProduct(id).then((latest) => { if (open) { setImpact(latest.impact); setPeopleWaiting(latest.peopleWaiting); } }, () => { if (open) setFailure({ title: "We could not check what uses it.", text: "Close this and try again." }); });
    return () => { open = false; };
  }, [id]);
  async function remove() {
    try {
      await deleteProduct(id);
    } catch (error) {
      const refused = productFailure(error, "Not deleted.");
      if (refused.code === "PRODUCT_IN_USE") setImpact(refused.detail as Impact); else setFailure(refused);
      return;
    }
    showAdminToast(`${nameEn} deleted`);
    productsChanged();
    onDeleted();
  }
  const used = impact && usedBy(impact);
  const affected = impact && affectedBy({ impact, peopleWaiting });
  if (used) return <AdminConfirmDialog key="used" open title={`${nameEn} cannot be deleted`} description={used} blocked={!canArchive || !active} cancelLabel={!active || !canArchive ? "Close" : selling ? "Keep selling" : "Keep it"} confirmLabel="Archive product" onCancel={onClose} onConfirm={async () => { await onArchive(); onClose(); }}>
    {active && canArchive && <p>Archive it instead. Customers no longer see it, {impact.orders > 0 && "the orders stay, "}and you can bring it back.</p>}
    {active && canArchive && affected && <p>{affected}</p>}
    {active && !canArchive && <p>You can archive it with the permission “{permissionLabel("catalog.product.write")}”.</p>}
  </AdminConfirmDialog>;
  return <AdminConfirmDialog key="delete" open title={`Delete ${nameEn}?`} description={impact ? "This cannot be undone." : failure ? undefined : "Checking what uses it."} blocked={!impact} cancelLabel="Keep it" confirmLabel="Delete product" destructive onCancel={onClose} onConfirm={remove}>
    {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
  </AdminConfirmDialog>;
}

/** Who notices that the berry is archived, or null when nobody does. A number the viewer may not see is never taken for zero. */
function affectedBy({ impact: { openOrders, waitingPlaces }, peopleWaiting }: Pick<ProductDetail, "impact" | "peopleWaiting">) {
  return [
    openOrders > 0 && (openOrders === 1 ? "1 open order goes on." : `${openOrders} open orders go on.`),
    peopleWaiting === null && waitingPlaces > 0 && `You need the permission “${permissionLabel("waiting_list.read")}” to see if people are waiting.`,
    peopleWaiting !== null && peopleWaiting > 0 && `${peopleWaiting === 1 ? "1 person is" : `${peopleWaiting} people are`} waiting, and nobody can be asked while it is archived.`,
  ].filter(Boolean).join(" ") || null;
}

/** Archives at once when nobody notices. Otherwise `question` says who is affected first, or that it is not known (#1504). */
export function useArchiveProduct(onFailure: (failure: ProductFailure) => void) {
  const [asked, setAsked] = useState<{ item: ProductItem; affected: string } | null>(null);
  async function archive(item: ProductItem) {
    const affected = await loadProduct(item.product.id).then(affectedBy, () => "We could not check the open orders and the waiting list. You can still archive it, and bring it back.");
    if (affected) setAsked({ item, affected }); else await archiveProduct(item, false, onFailure);
  }
  const question = asked && <AdminConfirmDialog open title={`Archive ${asked.item.product.nameEn}?`} description={asked.affected} cancelLabel="Keep it" confirmLabel="Archive product" onCancel={() => setAsked(null)} onConfirm={async () => { await archiveProduct(asked.item, false, onFailure); setAsked(null); }} />;
  return { archive, question };
}

/** Archiving can be undone, so it offers the way back. */
export async function archiveProduct({ product }: ProductItem, active: boolean, onFailure: (failure: ProductFailure) => void) {
  try {
    await setProductActive(product.id, active);
  } catch (error) {
    onFailure(productFailure(error, `${product.nameEn} was not ${active ? "brought back" : "archived"}.`));
    productsChanged();
    return;
  }
  showAdminToast(active ? `${product.nameEn} is back` : `${product.nameEn} archived`, active ? undefined : { label: "Bring it back", onClick: () => void archiveProduct({ product } as ProductItem, true, onFailure) });
  productsChanged();
}
