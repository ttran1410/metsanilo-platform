"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarRange, CircleAlert, ExternalLink, Eye, FileQuestion, Image as ImageIcon, Languages, Package, TriangleAlert, type LucideIcon } from "lucide-react";
import { permissionLabel, type Permission } from "@/lib/permissions";
import type { ProductLabel } from "../../orders/list/order-presentation";
import { adminLoadErrorMessage, AdminRequestError } from "../../shared/admin-response";
import { LeaveDialog } from "../../shared/leave-dialog";
import { useHeldBack } from "../../shared/use-held-back";
import { useLeavingPage } from "../../shared/use-leaving-page";
import { checkAdminConnection } from "../../ui/admin-connection-bar";
import { AdminButton, AdminButtonLink } from "../../ui/admin-controls";
import { AdminHeaderActions, AdminHeading } from "../../ui/admin-header-actions";
import { AdminListState, useCurrentInView, usePhone } from "../../ui/admin-list";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { AdminRowActionMenu } from "../../ui/admin-row-action-menu";
import { archiveProduct, DeleteProductDialog, useArchiveProduct } from "../product-dialogs";
import { ProductStateBadge, sellChecks, shopPageOf, type ProductDetail } from "../product-presentation";
import { conflictText, loadProduct, productFailure, productsChanged, saveProduct, useProductsChanged } from "../product-requests";
import type { ProductWorkspaceCapabilities } from "../product-workspace-capabilities";
import { ProductHarvests } from "../seasons/product-harvests";
import { parseProductSection, productUrl, type ProductSection } from "../url-state";
import { editsOf, FIELD_LABELS, FIELDS, shownFields, storedValue, withEdit, wrongFields, type Edits, type ProductField } from "./product-edits";
import { PhotosSection } from "./product-photos";
import { Card, PackagesSection, SaleDates, SellCard, TextSection, VisibilitySection, type FieldsForm } from "./product-sections";
import "../../settings/settings.css";
import "../products.css";

type PageProps = { productId: string; products: ProductLabel[]; capabilities: ProductWorkspaceCapabilities; enforced: boolean; today: string };

/** Everything about one product (#952). */
export function ProductPage(props: PageProps) {
  const { productId } = props;
  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  // Only the newest answer counts.
  const asked = useRef(0);
  const load = useCallback(async () => {
    const own = ++asked.current;
    try {
      const latest = await loadProduct(productId);
      if (own === asked.current) { setProduct(latest); setFailure(null); }
      return latest;
    } catch (error) {
      if (own === asked.current) setFailure(error);
      throw error;
    }
  }, [productId]);
  const reload = useCallback(() => { void load().catch(() => undefined); }, [load]);
  useEffect(() => { reload(); return () => { asked.current += 1; }; }, [reload]);
  useProductsChanged(reload);

  if (product) return <ProductEditor {...props} product={product} onProduct={setProduct} load={load} />;
  if (!failure) return <main className="ui-settings"><AdminHeading>Product</AdminHeading><div className="ui-product-loading" role="status"><span className="sr-only">Loading the product</span><i /><div><i /><i /></div><i /></div></main>;
  const missing = failure instanceof AdminRequestError && failure.code === "NOT_FOUND";
  return <main><AdminHeading>Product</AdminHeading><AdminListState tone={missing ? undefined : "blocked"} icon={missing ? <FileQuestion aria-hidden="true" /> : <CircleAlert aria-hidden="true" />} title={missing ? "This product does not exist" : "The product did not load"} text={missing ? "It may have been deleted." : adminLoadErrorMessage(failure, "", "Check your connection and try again.")}>
    {!missing && <AdminButton kind="main" onClick={() => { setFailure(null); reload(); }}>Try again</AdminButton>}
    <AdminButtonLink href="/admin/products">Back to products</AdminButtonLink>
  </AdminListState></main>;
}

const SECTIONS: Array<{ id: ProductSection; label: string; short: string; Icon: LucideIcon }> = [
  { id: "text", label: "Name and text", short: "Text", Icon: Languages },
  { id: "packages", label: "Packages", short: "Packages", Icon: Package },
  { id: "photos", label: "Photos", short: "Photos", Icon: ImageIcon },
  { id: "harvest", label: "Harvest", short: "Harvest", Icon: CalendarRange },
  { id: "visibility", label: "Visibility", short: "Visibility", Icon: Eye },
];
type Banner = { title: string; text: string; /** Fields somebody else changed. */ conflicts?: ProductField[] };
const UNKNOWN: Banner = { title: "It is not known if this was saved.", text: "The shop did not answer. Trying again is safe." };
const fixText = (fields: string[]) => `Fix ${fields.length} ${fields.length === 1 ? "field" : "fields"}: ${fields.map((field) => FIELD_LABELS[field] ?? field).join(", ")}.`;

function ProductEditor({ product, onProduct, load, products, capabilities, enforced, today }: PageProps & { product: ProductDetail; onProduct: (product: ProductDetail) => void; load: () => Promise<ProductDetail> }) {
  const { canEditCopy, canEditProducts, canDeleteProducts, canManagePackages, canManageMedia, canManageSeasons, canPlanCapacity } = capabilities;
  const router = useRouter();
  const phone = usePhone();
  const { id, nameEn, nameFi, active } = product.product;
  const name = nameEn || nameFi;
  const section = parseProductSection(useSearchParams().get("section"));
  const [edits, setEdits] = useState<Edits>({});
  const [errors, setErrors] = useState<FieldsForm["errors"]>({});
  const [banner, setBanner] = useState<Banner | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const running = useRef(false);
  /** The last save had no usable answer, so the next one first asks what is there. */
  const unsure = useRef(false);

  const changes = editsOf(edits).map(([field, { value }]) => ({ label: FIELDS[field].label, value }));
  const dirty = changes.length > 0;
  /** The person decided to leave, so nothing asks again. */
  const [left, setLeft] = useState(false);
  const { leavingTo, stay: stayFromLink } = useLeavingPage(dirty && !left);
  const [leavingBack, setLeavingBack] = useState(false);
  // Back changes the address before this page hears of it, so the address does not say what was open.
  const opened = useRef(section);
  const leaveBack = useHeldBack(dirty, () => { show(opened.current); setLeavingBack(true); }, "/admin/products");
  const leaving = dirty && (leavingBack || leavingTo !== null);
  const stay = () => { stayFromLink(); setLeavingBack(false); };
  function leave() {
    setLeft(true);
    stay();
    // The page added a history entry for Back, and `replace` takes it away.
    if (leavingTo !== null) router.replace(leavingTo); else leaveBack();
  }

  function show(next: ProductSection) {
    opened.current = next;
    window.history.replaceState(null, "", productUrl(id, next));
  }
  /** Opens a section and puts the focus on its field, or else its heading. A phone shows one section at a time, so it waits for it. */
  function go(next: ProductSection, field?: string) {
    show(next);
    setTimeout(() => {
      const card = document.getElementById(`product-${next}`);
      const control = field ? card?.querySelector<HTMLElement>(`[name="${field}"]`) : null;
      if (control) control.scrollIntoView?.({ block: "center" }); else if (phone) window.scrollTo(0, 0); else card?.scrollIntoView?.({ block: "start" });
      (control ?? card?.querySelector<HTMLElement>("h2"))?.focus({ preventScroll: true });
    });
  }

  // A link from another page can name a section, and all but a phone show that one further down.
  const arriving = useRef(section === "text" ? null : section);
  useEffect(() => {
    const timer = setTimeout(() => {
      const card = arriving.current && document.getElementById(`product-${arriving.current}`);
      arriving.current = null;
      if (!card) return;
      if (!phone) card.scrollIntoView?.({ block: "start" });
      card.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
    });
    return () => clearTimeout(timer);
  }, [phone]);

  // A refused save shows its first wrong field, or else its message, once that is on the page.
  const bannerRef = useRef<HTMLDivElement>(null);
  const showsBanner = useRef(false);
  const { archive, question } = useArchiveProduct(refuse);
  // A closing question gives the focus back to where it was, so this waits for that.
  const asking = leaving || deleting || question !== null;
  useEffect(() => {
    if (!showsBanner.current || !banner || asking) return;
    showsBanner.current = false;
    bannerRef.current?.scrollIntoView?.({ block: "center" });
    bannerRef.current?.focus({ preventScroll: true });
  }, [asking, banner]);

  function refuse(next: Banner, wrong: FieldsForm["errors"] = {}) {
    const first = (Object.keys(wrong) as ProductField[]).find((field) => field in FIELDS);
    showsBanner.current = !first;
    setErrors(wrong);
    setBanner(next);
    if (first) go(FIELDS[first].section, first);
  }

  /** True when nothing is left to save. */
  async function save(): Promise<boolean> {
    if (running.current || !dirty) return !dirty;
    running.current = true;
    setSaving(true);
    try { return await send(); } finally { running.current = false; setSaving(false); }
  }
  async function send() {
    setBanner(null);
    setErrors({});
    let pending = edits;
    if (unsure.current) {
      try {
        const latest = await load();
        pending = Object.fromEntries(editsOf(edits).filter(([field, { value }]) => latest.product[field] !== storedValue(field, value)));
        setEdits(pending);
        unsure.current = false;
      } catch {
        void checkAdminConnection();
        refuse(UNKNOWN);
        return false;
      }
    }
    const sent = editsOf(pending);
    if (sent.length > 0) {
      const wrong = wrongFields(pending, product.product);
      if (Object.keys(wrong).length > 0) { refuse({ title: "Not saved.", text: fixText(Object.keys(wrong)) }, wrong); return false; }
      try {
        const saved = await saveProduct(id, Object.fromEntries(sent.map(([field, { value }]) => [field, storedValue(field, value)])), Object.fromEntries(sent.map(([field, { from }]) => [field, from])));
        onProduct({ ...product, ...saved });
        // What was typed while the request ran is a new change, from the saved value.
        setEdits((now) => withEdit({}, saved.product, Object.fromEntries(editsOf(now).filter(([field, { value }]) => value !== pending[field]?.value).map(([field, { value }]) => [field, value]))));
      } catch (error) {
        const refused = productFailure(error, "Not saved.");
        if (refused.unknown) { unsure.current = true; void checkAdminConnection(); refuse(UNKNOWN); }
        else if (refused.conflict) refuse({ title: "Not saved.", text: `${conflictText(refused.conflict, FIELD_LABELS)} Load the latest version to see it. Your other changes stay.`, conflicts: refused.conflict.changedFields as ProductField[] });
        else if (refused.fields) refuse({ title: "Not saved.", text: fixText(Object.keys(refused.fields)) }, refused.fields);
        else refuse({ title: refused.title, text: refused.text });
        return false;
      }
    }
    showAdminToast(`${pending.nameEn?.value ?? name} saved`);
    productsChanged();
    return true;
  }

  async function loadLatest(conflicts: ProductField[]) {
    try {
      await load();
    } catch {
      void checkAdminConnection();
      return refuse({ title: "The latest version did not load.", text: "Try again.", conflicts });
    }
    setEdits((old) => Object.fromEntries(editsOf(old).filter(([field]) => conflicts.length > 0 && !conflicts.includes(field))));
    setBanner(null);
    showAdminToast("The latest version is loaded");
    if (conflicts[0] in FIELDS) go(FIELDS[conflicts[0]].section, conflicts[0]);
  }
  function discard() {
    setEdits({});
    setErrors({});
    setBanner(null);
    // The button that was pressed goes away.
    setTimeout(() => document.querySelector<HTMLElement>(`#product-${opened.current} h2`)?.focus({ preventScroll: true }));
  }

  const form: FieldsForm = {
    values: shownFields(product.product, edits), errors, save: () => void save(),
    set: (values) => {
      setEdits((old) => withEdit(old, product.product, values));
      // A corrected field loses its message at once; the save checks again.
      if (Object.keys(errors).length > 0) {
        const still = wrongFields(withEdit(edits, product.product, values), product.product);
        setErrors((old) => Object.fromEntries(Object.entries(old).filter(([field]) => field in still)));
      }
    },
  };
  const tabs = useCurrentInView<HTMLElement>(`${section} ${phone}`);
  const shopPage = shopPageOf(product);
  const setActive = (next: boolean) => { setBanner(null); return archiveProduct(product, next, refuse); };
  const menu = [
    ...(canEditProducts ? [active ? { id: "archive", label: "Archive product", onClick: () => { setBanner(null); void archive(product); } } : { id: "restore", label: "Bring back", onClick: () => void setActive(true) }] : []),
    ...(canDeleteProducts ? [{ id: "delete", label: "Delete product", danger: true, onClick: () => setDeleting(true) }] : []),
  ];
  const editsFields = canEditCopy || canEditProducts;
  const canChange = editsFields || canManagePackages || canManageMedia;
  /** The permission a section needs. Somebody who can change nothing reads that once, at the top. */
  const needs = (can: boolean, permission: Permission) => canChange && !can && permission;
  const incomplete = new Set(sellChecks(product).filter(({ done }) => active && !done).map((check) => check.section));
  const shown = (one: ProductSection) => !phone || one === section;
  const follow = (next: ProductSection) => (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(next);
  };

  return <>
    <AdminHeading>{name}{!phone && <ProductStateBadge item={product} />}</AdminHeading>
    <AdminHeaderActions>
      {!phone && editsFields && <div className="ui-settings-save">
        <p role="status">{dirty ? `${changes.length} ${changes.length === 1 ? "change" : "changes"} not saved` : "All changes saved"}</p>
        {dirty && <AdminButton kind="quiet" disabled={saving} onClick={discard}>Discard</AdminButton>}
        <AdminButton kind="main" saving={saving} aria-disabled={!dirty} onClick={form.save}>Save changes</AdminButton>
      </div>}
      {phone && shopPage && <a className="ui-button ui-button-quiet ui-button-medium ui-button-icon" href={shopPage} target="_blank" rel="noreferrer" aria-label="View in shop" title="View in shop"><ExternalLink aria-hidden="true" /></a>}
      {menu.length > 0 && <AdminRowActionMenu compact="header" label="More actions" items={menu} />}
    </AdminHeaderActions>
    <main className="ui-settings ui-product-page">
      {banner && <div ref={bannerRef} tabIndex={-1} className="ui-settings-banner"><AdminNote kind="blocking-error" title={banner.title} text={banner.text} action={banner.conflicts && <AdminButton size="small" onClick={() => void loadLatest(banner.conflicts!)}>Load the latest version</AdminButton>} /></div>}
      {!canChange && <div className="ui-settings-banner"><AdminNote kind="information" id="products-view-only" title="You can look, but not change products." text={`Ask an admin for the permission “${permissionLabel("catalog.product.write")}”.`} /></div>}
      <nav ref={tabs} className={phone ? "ui-list-views ui-product-tabs" : "ui-settings-nav"} aria-label="Product sections">
        {SECTIONS.map(({ id: one, label, short, Icon }) => phone
          ? <button key={one} type="button" aria-current={one === section || undefined} onClick={() => go(one)}>{short}{incomplete.has(one) && <TriangleAlert role="img" aria-label="Something is missing" />}</button>
          : <a key={one} href={productUrl(id, one)} aria-current={one === section || undefined} onClick={follow(one)}><Icon aria-hidden="true" /><span>{label}</span>{incomplete.has(one) && <TriangleAlert className="ui-product-lacks" role="img" aria-label="Something is missing" />}</a>)}
      </nav>
      <div className="ui-settings-body">
        {shown("text") && <TextSection product={product} form={form} products={products} needs={needs(canEditCopy, "catalog.product.copy")} canEditCopy={canEditCopy} canEditProducts={canEditProducts} />}
        {shown("packages") && <PackagesSection product={product} needs={needs(canManagePackages, "catalog.package.write")} canEdit={canManagePackages} />}
        {shown("photos") && <PhotosSection product={product} needs={needs(canManageMedia, "media.write")} canEdit={canManageMedia} phone={phone} barTaken={dirty} load={load} />}
        {shown("harvest") && <Card id="harvest" title="Harvest" needs={needs(canManageSeasons, "catalog.product.write")}>
          {/* Who can order is part of each harvest's state, so a saved change reads them again. */}
          <ProductHarvests key={String(product.product.showOnReserve)} productId={id} berry={product.product.nameEn || product.product.nameFi} canManage={canManageSeasons} canPlanCapacity={canPlanCapacity} enforced={enforced} today={today} onChanged={productsChanged} onVisibility={() => go("visibility", "showOnReserve")} />
          {product.sales.datesEditable && <SaleDates form={form} disabled={!canEditProducts} />}
        </Card>}
        {shown("visibility") && <VisibilitySection product={product} form={form} needs={needs(canEditProducts, "catalog.product.write")} canEdit={canEditProducts} />}
      </div>
      {shown("text") && <SellCard product={product} today={today} capabilities={capabilities} onGo={go} />}
      {phone && dirty && <div className="ui-settings-bar"><AdminButton kind="quiet" disabled={saving} onClick={discard}>Discard</AdminButton><AdminButton kind="main" saving={saving} onClick={form.save}>Save changes</AdminButton></div>}
    </main>
    {leaving && <LeaveDialog changes={changes} saving={saving} onStay={stay} onLeave={leave} onSave={() => void save().then((done) => { if (done) leave(); else stay(); })} />}
    {question}
    {deleting && <DeleteProductDialog item={product} canArchive={canEditProducts} onClose={() => setDeleting(false)} onArchive={() => setActive(false)} onDeleted={() => { setLeft(true); router.replace("/admin/products"); }} />}
  </>;
}
