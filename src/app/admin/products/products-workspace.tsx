"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, FileQuestion, Plus } from "lucide-react";
import { permissionLabel } from "@/lib/permissions";
import { orderLitres, orderMoney } from "../orders/list/order-presentation";
import { seasonOptionLabel, type SeasonListItem } from "../seasons/season-model";
import { formatAdminQueryError } from "../shared/admin-query-result";
import { useAdminListAddress, useAdminListData, useOpenRecord } from "../shared/use-admin-list";
import { AdminButton, AdminButtonLink } from "../ui/admin-controls";
import { AdminHeaderActions, AdminHeading } from "../ui/admin-header-actions";
import { AdminList, AdminListPreview, AdminListState, type AdminListColumn } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { AdminRowActionMenu } from "../ui/admin-row-action-menu";
import { archiveProduct, DeleteProductDialog, NewProductDialog, useArchiveProduct } from "./product-dialogs";
import { gapsOf, harvestDates, notInShop, packagePrices, ProductMark, productState, ProductStateBadge, shopPageOf, staffOnlyReason, type ProductDetail, type ProductItem } from "./product-presentation";
import { moveProduct, productFailure, productPath, productsChanged, useProductsChanged, type ProductFailure } from "./product-requests";
import type { ProductWorkspaceCapabilities } from "./product-workspace-capabilities";
import { PRODUCTS_ADDRESS, productsRequestPath, productUrl } from "./url-state";
import "./products.css";

/** The counts cover the whole shop, not the search. */
type ProductPage = { items: ProductItem[]; total: number; viewCounts: { all: number; selling: number; needsWork: number; archived: number } };

const EMPTY = {
  all: { title: "No products yet", text: "Add the first berry with one package and its price." },
  selling: { title: "Nothing sells now", text: "A product sells when it is on the reservation page and has a package, a harvest that has started and litres to sell." },
  needs_work: { title: "Nothing to finish", text: "Every product has its texts, a photo, a package, a harvest and litres." },
  archived: { title: "No archived products", text: "A product you archive leaves the shop and comes here." },
};

export function ProductsWorkspace({ capabilities }: { capabilities: ProductWorkspaceCapabilities }) {
  const router = useRouter();
  const [address, change] = useAdminListAddress(PRODUCTS_ADDRESS);
  const list = useAdminListData<ProductPage>(productsRequestPath(address), "products-list", "Products");
  const seasons = useAdminListData<SeasonListItem[]>("/api/admin/seasons", "product-season-filter", "Seasons");
  const detail = useAdminListData<ProductDetail>(address.open ? productPath(address.open) : null, "product-detail", "The product");
  const item = useOpenRecord<ProductItem>(list.data?.items.find(({ product }) => product.id === address.open) ?? detail.data, address.open, detail.failure !== null, productId);
  const [dialog, setDialog] = useState<{ kind: "new" } | { kind: "delete"; item: ProductItem } | null>(null);
  const [failure, setFailure] = useState<ProductFailure | null>(null);

  const { reload: reloadList } = list;
  const { reload: reloadDetail } = detail;
  useProductsChanged(useCallback(() => { reloadList(); reloadDetail(); }, [reloadList, reloadDetail]));
  const { canEditCopy, canEditProducts, canDeleteProducts, canManagePackages, canManageMedia } = capabilities;
  const canCreate = canEditProducts && canManagePackages;
  const canChange = canEditCopy || canEditProducts || canManagePackages || canManageMedia;
  const counts = list.latest?.viewCounts;
  const close = () => change({ open: "" });
  const setActive = (row: ProductItem, active: boolean) => { setFailure(null); return archiveProduct(row, active, setFailure); };
  const { archive, question } = useArchiveProduct(setFailure);

  async function move({ product }: ProductItem, direction: "up" | "down") {
    setFailure(null);
    try {
      const { moved } = await moveProduct(product.id, direction);
      showAdminToast(moved ? `${product.nameEn} moved ${direction}. The shop shows the same order.` : `${product.nameEn} is already ${direction === "up" ? "first" : "last"}`);
    } catch (error) {
      setFailure(productFailure(error, `${product.nameEn} did not move.`));
    }
    productsChanged();
  }

  function menu(row: ProductItem) {
    const shopPage = shopPageOf(row);
    // Moving counts every product, so it makes sense only where all of them show.
    const moves = canEditProducts && address.view === "all" && !address.q && !address.filters.seasonId;
    return [
      { id: "open", label: canChange ? "Edit product" : "Open product", onClick: () => router.push(productUrl(row.product.id)) },
      { id: "shop", label: "View in shop", unavailable: notInShop(row) ?? undefined, onClick: () => { if (shopPage) window.open(shopPage, "_blank", "noopener"); } },
      ...(moves ? [{ id: "up", label: "Move up", onClick: () => void move(row, "up") }, { id: "down", label: "Move down", onClick: () => void move(row, "down") }] : []),
      ...(canEditProducts ? [row.product.active ? { id: "archive", label: "Archive", onClick: () => { setFailure(null); void archive(row); } } : { id: "restore", label: "Bring back", onClick: () => void setActive(row, true) }] : []),
      ...(canDeleteProducts ? [{ id: "delete", label: "Delete", danger: true, onClick: () => setDialog({ kind: "delete", item: row }) }] : []),
    ];
  }

  const columns: Array<AdminListColumn<ProductItem>> = [
    { id: "name", label: "Product", width: "30%", cell: ({ product }) => <span className="ui-product-cell"><ProductMark color={product.color} /><span><strong>{product.nameEn || product.nameFi}</strong><small>{product.nameFi}</small></span></span> },
    { id: "state", label: "State", width: "24%", cell: (row) => { const { more } = productState(row); return <><ProductStateBadge item={row} />{more.length > 0 && <small className="ui-list-line" title={more.join(", ")}>{more.join(", ")}</small>}</>; } },
    { id: "packages", label: "Packages", width: "22%", cell: (row) => packagePrices(row) || <span className="ui-product-quiet">None</span> },
    { id: "harvest", label: "Harvest", wide: true, cell: (row) => harvestDates(row) ?? <span className="ui-product-quiet">None</span> },
    { id: "more", label: "", width: "52px", align: "right", cell: (row) => <AdminRowActionMenu compact="row" label={`More actions for ${row.product.nameEn}`} items={menu(row)} /> },
  ];
  const missing = detail.failure?.code === "NOT_FOUND";

  return (
    <main className="contents">
      <AdminHeading>{address.view === "needs_work" ? "Needs work" : "Products"}</AdminHeading>
      {canCreate && <AdminHeaderActions><AdminButton kind="main" className="ui-header-new" icon={<Plus aria-hidden="true" />} onClick={() => setDialog({ kind: "new" })}><span>New<span> product</span></span></AdminButton></AdminHeaderActions>}
      <AdminList
        one="product"
        many="products"
        views={[
          { id: "all", label: "All", count: counts?.all },
          { id: "selling", label: "Selling", count: counts?.selling },
          { id: "needs_work", label: "Needs work", count: counts?.needsWork },
          { id: "archived", label: "Archived", count: counts?.archived },
        ]}
        view={address.view}
        search={{ label: "Product name or code", value: address.q }}
        filters={[{ name: "seasonId", label: "Season", value: address.filters.seasonId, options: (seasons.data ?? []).map((season) => ({ value: season.id, label: seasonOptionLabel(season) })) }]}
        rows={list.data?.items ?? null}
        total={list.data?.total ?? 0}
        page={address.page}
        pageSize={address.pageSize}
        failure={list.failure}
        onRetry={list.retry}
        onChange={change}
        rowId={productId}
        columns={columns}
        phoneHref={({ product }) => productUrl(product.id)}
        phoneRow={(row) => <span className="ui-product-phone-row"><ProductMark color={row.product.color} /><span><strong>{row.product.nameEn || row.product.nameFi}</strong><small>{packagePrices(row) || "No packages"}</small></span><ProductStateBadge item={row} short /></span>}
        empty={{ ...EMPTY[address.view], action: address.view === "all" ? canCreate && <AdminButton onClick={() => setDialog({ kind: "new" })}>New product</AdminButton> : <AdminButton onClick={() => change({ view: "all" })}>All products</AdminButton> }}
        notice={<>
          {failure && <AdminNote kind="partial-failure" title={failure.title} text={failure.text} onClose={() => setFailure(null)} />}
          {!canChange && <AdminNote kind="information" id="products-view-only" title="You can look, but not change products." text={`Ask an admin for the permission “${permissionLabel("catalog.product.write")}”.`} />}
        </>}
        openId={address.open}
        preview={address.open && (item
          ? <ProductPreview item={item} week={detail.data?.week ?? null} weekFailed={detail.failure !== null} canChange={canChange} canEditProducts={canEditProducts} onClose={close} />
          : detail.failure && <AdminListPreview id={address.open} title="Product" onClose={close}>
            <AdminListState icon={<FileQuestion aria-hidden="true" />} title={missing ? "This product does not exist" : "The product did not load"} text={missing ? "It may have been deleted." : formatAdminQueryError(detail.failure, "The product did not load")}>{missing ? <AdminButton onClick={close}>Back to products</AdminButton> : <AdminButton kind="main" onClick={detail.retry}>Try again</AdminButton>}</AdminListState>
          </AdminListPreview>)}
      />
      {dialog?.kind === "new" && <NewProductDialog onClose={() => setDialog(null)} onCreated={({ product }) => {
        showAdminToast(`${product.nameEn} created. Customers cannot order it yet.`);
        productsChanged();
        router.push(productUrl(product.id));
      }} />}
      {question}
      {dialog?.kind === "delete" && <DeleteProductDialog item={dialog.item} canArchive={canEditProducts} onClose={() => setDialog(null)} onArchive={() => setActive(dialog.item, false)} onDeleted={() => { setDialog(null); if (address.open === dialog.item.product.id) close(); }} />}
    </main>
  );
}

const productId = ({ product }: ProductItem) => product.id;

function ProductPreview({ item, week, weekFailed, canChange, canEditProducts, onClose }: { item: ProductItem; week: ProductDetail["week"] | null; weekFailed: boolean; canChange: boolean; canEditProducts: boolean; onClose: () => void }) {
  const { product, packages } = item;
  const gaps = product.active ? gapsOf(item) : [];
  const shopPage = shopPageOf(item);
  const absent = notInShop(item);
  const staffOnly = staffOnlyReason(item);
  const sold = packages.filter(({ active }) => active);
  const litres = (ml: number | undefined) => ml === undefined ? weekFailed ? "Did not load" : "…" : orderLitres(ml);
  return (
    <AdminListPreview id={product.id} title={product.nameEn || product.nameFi} lead={<ProductMark color={product.color} />} onClose={onClose} actions={<>
      <AdminButtonLink kind="main" href={productUrl(product.id)}>{canChange ? "Edit product" : "Open product"}</AdminButtonLink>
      {shopPage && <a className="ui-button ui-button-second ui-button-medium" href={shopPage} target="_blank" rel="noreferrer"><ExternalLink aria-hidden="true" />View in shop</a>}
    </>}>
      {gaps.length > 0 ? <AdminNote kind="warning" id={`product-gaps-${product.id}`} text={gaps.map(({ text }) => text).join(" ")} /> : <div><ProductStateBadge item={item} /></div>}
      {absent ? <p className="ui-product-quiet">Not in the shop. {absent}</p> : staffOnly && <p className="ui-product-quiet">{staffOnly}</p>}
      {staffOnly && canEditProducts && <div><AdminButtonLink size="small" aria-label="Change who can order it" href={productUrl(product.id, "visibility")}>Change</AdminButtonLink></div>}
      <section className="ui-product-facts"><h3>Packages</h3>{sold.length > 0 ? <dl>{sold.map(({ id, labelEn, priceCents }) => <div key={id}><dt>{labelEn}</dt><dd><strong>{orderMoney(priceCents)}</strong></dd></div>)}</dl> : <p className="ui-product-quiet">No package in use.</p>}</section>
      <section className="ui-product-facts"><h3>Next 7 days</h3><dl><div><dt>Reserved</dt><dd>{litres(week?.reservedMl)}</dd></div><div><dt>Left to sell</dt><dd>{litres(week?.leftMl)}</dd></div></dl></section>
    </AdminListPreview>
  );
}
