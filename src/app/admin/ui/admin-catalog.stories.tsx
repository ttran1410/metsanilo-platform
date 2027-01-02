import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import type { ProductGap } from "@/domain/product-sales";
import { ShopPhotos } from "../media/shop-photos";
import { StorefrontTabs } from "../theme/storefront-tabs";
import { ProductPage } from "../products/[id]/product-page";
import type { ProductColor, ProductDetail, ProductItem } from "../products/product-presentation";
import type { ProductWorkspaceCapabilities } from "../products/product-workspace-capabilities";
import { ProductsWorkspace } from "../products/products-workspace";
import { adminFont } from "./admin-font";
import { AdminHeadingSlot } from "./admin-header-actions";
import { AdminToastRegion } from "./admin-messages";
import "./admin-menu.css";

const TODAY = "2026-12-29";
function berry(id: string, nameEn: string, nameFi: string, color: ProductColor, prices: [number, number], change: { gaps?: ProductGap[]; active?: boolean; descriptionEn?: string } = {}): ProductItem {
  const { gaps = [], active = true, descriptionEn = `Hand-picked ${nameEn.toLowerCase()} from Satakunta.` } = change;
  const planned = !gaps.includes("HARVEST");
  const item: ProductItem = {
    product: { id, shopId: "story", code: id.toUpperCase(), slug: id, nameFi, nameEn, descriptionFi: `${nameFi}, käsin poimittu Satakunnasta.`, descriptionEn, availableFrom: "2026-12-20", availableThrough: "2027-02-15", active, showOnHomepage: true, showOnReserve: true, offSeasonDisplay: "SHOW", sortOrder: 0, color },
    packages: prices.map((priceCents, index) => ({ id: `${id}-${index}`, shopId: "story", productId: id, labelFi: index ? "10 litraa" : "5 litraa", labelEn: index ? "10 litres" : "5 litres", volumeMl: index ? 10_000 : 5_000, priceCents, active: true, sortOrder: index, isDefault: index === 0 })),
    sales: { state: active ? planned ? "IN_SEASON" : "NO_HARVEST" : "ARCHIVED", windows: planned ? [{ assignmentId: `${id}-harvest`, startDate: "2026-12-20", endDate: "2027-02-15", status: "ACTIVE" }] : [], datesEditable: false, hiddenOffSeason: false },
    media: [], gaps, selling: active && planned && !gaps.includes("CAPACITY"),
  };
  return item;
}
const items = [
  berry("blueberry", "Blueberry", "Mustikka", "blue", [4000, 7500]),
  berry("lingonberry", "Lingonberry", "Puolukka", "red", [3500, 6500]),
  berry("raspberry", "Raspberry", "Vadelma", "pink", [5500, 10500], { gaps: ["DESCRIPTION_EN"], descriptionEn: "" }),
  berry("cloudberry", "Cloudberry", "Lakka", "amber", [9000, 17500], { gaps: ["PHOTO"] }),
  berry("strawberry", "Strawberry", "Mansikka", "teal", [4500, 8000], { gaps: ["DESCRIPTION_EN", "PHOTO", "HARVEST", "CAPACITY"], descriptionEn: "" }),
];
const drawing = (color: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220"><rect width="320" height="220" fill="#f3e6d0"/><g fill="${color}"><circle cx="80" cy="85" r="42"/><circle cx="175" cy="60" r="32"/><circle cx="245" cy="130" r="48"/><circle cx="135" cy="165" r="36"/></g></svg>`)}`;
const picture = (id: string, altFi: string, altEn: string, color: string, isPrimary = false): ProductItem["media"][number] => ({ id, attachmentId: id, shopId: "story", url: drawing(color), pathname: id, mimeType: "image/svg+xml", sizeBytes: 1000, altFi, altEn, captionFi: "", captionEn: "", active: true, createdAt: "2026-12-01T10:00:00.000Z", sortOrder: 0, isPrimary });
const labels = items.map(({ product: { id, nameFi, nameEn, color } }) => ({ id, nameFi, nameEn, color }));
const detailOf = (item: ProductItem): ProductDetail => ({ ...item, impact: { openOrders: item.product.id === "strawberry" ? 0 : 12, orders: item.product.id === "strawberry" ? 0 : 40, harvests: item.sales.windows.length, plannedDays: 0, photos: 0, reviews: 0, waitingPlaces: 0, pickingTrips: 0, berryPurchases: 0 }, peopleWaiting: 0, week: { from: TODAY, to: "2027-01-04", reservedMl: 105_000, leftMl: 735_000 } });

/** Keeps what the photo stories change until the story opens again. */
function photoServer(start: ProductItem["media"]) {
  let media = start;
  return async (method: string, { pathname, searchParams }: URL, init?: RequestInit) => {
    if (method === "POST") {
      const form = init!.body as FormData;
      const file = form.get("file") as File;
      media = [...media, { ...picture(`new-${media.length}`, String(form.get("altFi")), String(form.get("altEn")), "", media.length === 0), url: URL.createObjectURL(file), sizeBytes: file.size }];
    } else if (method === "DELETE") {
      const next = searchParams.get("replacementAttachmentId");
      media = media.filter(({ attachmentId }) => attachmentId !== searchParams.get("attachmentId")).map((item) => next ? { ...item, isPrimary: item.attachmentId === next } : item);
    } else if (method === "PATCH") {
      const id = pathname.split("/").at(-1);
      const body = JSON.parse(String(init!.body)) as { action: string; altFi: string; altEn: string; attachmentIds: string[] };
      media = body.action === "reorder" ? body.attachmentIds.map((one) => media.find(({ attachmentId }) => attachmentId === one)!)
        : media.map((item) => body.action === "primary" ? { ...item, isPrimary: item.attachmentId === id } : item.attachmentId === id ? { ...item, altFi: body.altFi, altEn: body.altEn } : item);
    }
    return media;
  };
}
const threePhotos = [picture("crate", "Lakkoja puulaatikossa", "Cloudberries in a wooden crate", "#c8820f", true), picture("bog", "Lakkoja suolla", "Cloudberries on a bog", "#b8741a"), picture("box", "Täysi 5 litran laatikko", "A 5 litre box, full", "#d9992f")];

/** Answers the page's requests, because Storybook has no server. */
function answer({ conflict = false, fails = false, waits = false, photos = [] as ProductItem["media"], notSent = false } = {}) {
  return () => {
    const photoAnswer = photoServer(photos);
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const url = new URL(String(input), window.location.origin);
      const { pathname, searchParams } = url;
      if (!pathname.startsWith("/api/admin/")) return original(input, init);
      if (waits) return new Promise(() => {});
      if (fails) return Response.json({ code: "INTERNAL_ERROR", message: "Failed" }, { status: 500 });
      if (pathname.startsWith("/api/admin/media")) {
        if (notSent && init?.method === "POST") throw new TypeError("Failed to fetch");
        return Response.json({ data: await photoAnswer(init?.method ?? "GET", url, init) });
      }
      if (pathname.endsWith("/seasons")) return Response.json({ data: [] });
      const one = items.find(({ product }) => pathname.includes(`/products/${product.id}`));
      if (init?.method && conflict) return Response.json({ code: "STALE_VERSION", message: "Changed", detail: { changedFields: ["nameEn"], updatedBy: "Maija Mäkinen", updatedAt: "2026-12-01T10:00:00.000Z" } }, { status: 409 });
      if (one) return Response.json({ data: { ...detailOf(one), media: await photoAnswer("GET", url) } });
      const view = searchParams.get("view");
      const rows = items.filter(({ gaps, selling }) => view === "archived" ? false : view === "selling" ? selling : view === "needs_work" ? gaps.length > 0 : true);
      return Response.json({ data: { items: rows, total: rows.length, viewCounts: { all: 5, selling: 4, needsWork: 3, archived: 0 } } });
    };
    return () => { window.fetch = original; };
  };
}
const at = (pathname: string, query: Record<string, string> = {}) => ({ nextjs: { appDirectory: true, navigation: { pathname, query } } });
const everything: ProductWorkspaceCapabilities = { canEditCopy: true, canEditProducts: true, canDeleteProducts: true, canManagePackages: true, canManageMedia: true, canManageSeasons: true, canPlanCapacity: true };
const nothing = Object.fromEntries(Object.keys(everything).map((name) => [name, false])) as ProductWorkspaceCapabilities;

function Frame({ title, children }: { title?: string; children: ReactNode }) {
  return <><div className={`admin-app ${adminFont.variable}`}><header className="ui-shell-header" style={{ margin: 0 }}><div className="ui-header-row"><span id="ui-header-back" className="ui-header-back-step" /><h1 className="ui-header-title">{title ?? <AdminHeadingSlot />}</h1><div id="ui-header-actions" className="ui-header-actions" /></div></header><div className="ui-shell-content" style={{ margin: 0 }}>{children}</div></div><AdminToastRegion className={adminFont.variable} /></>;
}
const list = (capabilities = everything) => <Frame title="Products"><ProductsWorkspace capabilities={capabilities} /></Frame>;
const page = (productId: string, capabilities = everything) => <Frame><ProductPage productId={productId} products={labels} capabilities={capabilities} enforced today={TODAY} /></Frame>;

const meta = { title: "Admin / Catalog", parameters: { layout: "fullscreen", ...at("/admin/products") }, beforeEach: answer() } satisfies Meta;
export default meta;
type Story = StoryObj;
export const List: Story = { render: () => list() };
export const ListPreview: Story = { render: () => list(), parameters: at("/admin/products", { open: "raspberry" }) };
export const NeedsWork: Story = { render: () => list(), parameters: at("/admin/products", { view: "needs_work" }) };
export const ListViewOnly: Story = { render: () => list(nothing) };
export const ListDidNotLoad: Story = { render: () => list(), beforeEach: answer({ fails: true }) };
export const Editor: Story = { render: () => page("raspberry"), parameters: at("/admin/products/raspberry") };
export const EditorPackages: Story = { render: () => page("raspberry"), parameters: at("/admin/products/raspberry", { section: "packages" }) };
export const EditorVisibility: Story = { render: () => page("raspberry"), parameters: at("/admin/products/raspberry", { section: "visibility" }) };
export const EditorNewProduct: Story = { render: () => page("strawberry"), parameters: at("/admin/products/strawberry") };
export const EditorOnSale: Story = { render: () => page("blueberry"), parameters: at("/admin/products/blueberry") };
/** Change the English name and save. */
export const EditorLoading: Story = { render: () => page("raspberry"), parameters: at("/admin/products/raspberry"), beforeEach: answer({ waits: true }) };
export const EditorConflict: Story = { render: () => page("raspberry"), parameters: at("/admin/products/raspberry"), beforeEach: answer({ conflict: true }) };
/** A content creator writes texts and adds photos; the rest is read-only (#603). */
export const EditorCopyOnly: Story = { render: () => page("raspberry", { ...nothing, canEditCopy: true, canManageMedia: true }), parameters: at("/admin/products/raspberry") };
export const EditorViewOnly: Story = { render: () => page("raspberry", nothing), parameters: at("/admin/products/raspberry") };
const photosOf = at("/admin/products/cloudberry", { section: "photos" });
export const EditorNoPhoto: Story = { render: () => page("cloudberry"), parameters: photosOf };
export const EditorPhotos: Story = { render: () => page("cloudberry"), parameters: photosOf, beforeEach: answer({ photos: threePhotos }) };
export const EditorPhotosViewOnly: Story = { render: () => page("cloudberry", nothing), parameters: photosOf, beforeEach: answer({ photos: threePhotos }) };
/** Add a photo: the connection fails, and the texts stay. */
export const EditorPhotoNotSent: Story = { render: () => page("cloudberry"), parameters: photosOf, beforeEach: answer({ notSent: true }) };
export const StorefrontPhotos: Story = { render: () => <Frame title="Storefront"><main className="ui-photos-page"><StorefrontTabs current="photos" access={{ photos: true, theme: true }} /><ShopPhotos canEdit /></main></Frame>, parameters: at("/admin/media") };
