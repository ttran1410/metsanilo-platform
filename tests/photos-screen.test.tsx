// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PICTURE_TYPES, PHOTO_TYPES, readyPhoto } from "@/app/admin/media/photo-file";
import type { Photo } from "@/app/admin/media/photo-requests";
import { ShopPhotos } from "@/app/admin/media/shop-photos";
import { PhotosSection } from "@/app/admin/products/[id]/product-photos";
import type { ProductDetail } from "@/app/admin/products/product-presentation";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { shownText } from "./shown-text";

const MB = 1024 * 1024;
const fileOf = (name: string, type: string, bytes = 10) => new File([new Uint8Array(bytes)], name, { type });

let container: HTMLDivElement;
let root: Root;
let photos: Photo[];
let pages: Record<string, Photo | null>;
let writes: string[];
let sent: Array<Record<string, string>>;
/** What happens to the next write: the answer is lost after it was saved, or it never arrives. */
let next: "lost" | "offline" | Response | null;
/** Whether the browser can open the file, and how large it writes a picture of this width. */
let opens: boolean;
let written: (width: number) => number;
let canvases: Array<{ width: number; height: number; type: string }>;
let writesAs: (asked: string) => string;

const photo = (id: string, isPrimary = false): Photo => ({ id: `asset-${id}`, attachmentId: id, url: `/uploads/${id}.jpg`, altFi: `${id} fi`, altEn: `${id} en`, sizeBytes: 100, isPrimary });

async function server(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input), "http://localhost");
  const method = init?.method ?? "GET";
  const pageKey = url.searchParams.get("pageKey");
  if (method === "GET") return Response.json({ data: pageKey ? [pages[pageKey]].filter(Boolean) : photos });
  writes.push(`${method} ${url.pathname.replace("/api/admin/", "")}${url.search}`);
  const planned = next;
  next = null;
  if (planned === "offline") throw new TypeError("Failed to fetch");
  if (planned instanceof Response) return planned;
  if (method === "POST") {
    const form = init!.body as FormData;
    const file = form.get("file") as File;
    const values = { ...Object.fromEntries([...form.entries()].filter(([name]) => name !== "file").map(([name, value]) => [name, String(value)])), file: file.name };
    sent.push(values);
    const added = { ...photo(`new${sent.length}`, photos.length === 0), altFi: String(form.get("altFi")), altEn: String(form.get("altEn")), sizeBytes: file.size };
    if (form.get("pageKey")) pages[String(form.get("pageKey"))] = added; else photos = [...photos, added];
  } else if (method === "DELETE") {
    const replacement = url.searchParams.get("replacementAttachmentId");
    photos = photos.filter(({ attachmentId }) => attachmentId !== url.searchParams.get("attachmentId")).map((item) => replacement ? { ...item, isPrimary: item.attachmentId === replacement } : item);
  } else {
    const id = url.pathname.split("/").at(-1);
    const body = JSON.parse(String(init!.body)) as { action: string; altFi: string; altEn: string; attachmentIds: string[] };
    if (body.action === "reorder") photos = body.attachmentIds.map((one) => photos.find(({ attachmentId }) => attachmentId === one)!);
    else photos = photos.map((item) => body.action === "primary" ? { ...item, isPrimary: item.attachmentId === id } : item.attachmentId === id ? { ...item, altFi: body.altFi, altEn: body.altEn } : item);
  }
  if (planned === "lost") throw new TypeError("Failed to fetch");
  return Response.json({ data: {} });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  photos = []; pages = { logo: null }; writes = []; sent = []; next = null; opens = true; canvases = [];
  written = () => MB; writesAs = (asked) => asked;
  vi.spyOn(globalThis, "fetch").mockImplementation(server);
  Object.assign(HTMLElement.prototype, { showPopover: () => undefined, hidePopover: () => undefined });
  HTMLImageElement.prototype.decode = async () => { if (!opens) throw new Error("EncodingError"); };
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(3000);
  vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(4000);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn() } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, done: BlobCallback, type = "") {
    canvases.push({ width: this.width, height: this.height, type });
    done(new Blob([new Uint8Array(written(this.width))], { type: writesAs(type) }));
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
const render = async (screen: ReactNode) => { await act(async () => root.render(createElement("div", null, screen, createElement(AdminToastRegion)))); await settle(); };
async function openProduct({ canEdit = true, phone = false } = {}) {
  const screen = (): ReactNode => createElement("div", null, createElement(PhotosSection, { product: { product: { id: "blue", nameFi: "Mustikka", nameEn: "Blueberry" }, media: photos } as unknown as ProductDetail, needs: false, canEdit, phone, barTaken: false, load: async () => root.render(screen()) }), createElement(AdminToastRegion));
  const draw = async () => { await act(async () => root.render(screen())); await settle(); };
  await draw();
  return draw;
}
const text = (selector = "body") => { const element = document.querySelector(selector); return element ? shownText(element) : ""; };
const control = (label: string) => [...document.querySelectorAll<HTMLElement>("button")].findLast((item) => (item.getAttribute("aria-label") ?? shownText(item)) === label);
async function press(label: string) {
  expect(control(label), label).toBeDefined();
  await act(async () => control(label)!.click());
  await settle();
}
async function pick(file: File, label = "Choose a photo") {
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
}
const field = (name: string) => document.querySelector<HTMLInputElement>(`[role=dialog] [name=${name}]`)!;
async function type(name: string, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(name), value);
    field(name).dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const shown = () => [...document.querySelectorAll("[data-photo]")].map((item) => item.getAttribute("data-photo"));
const focused = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;

describe("a chosen file", () => {
  it("is sent as it is up to exactly 2 MB, and made smaller above that", async () => {
    const small = fileOf("a.jpg", "image/jpeg", 2 * MB);
    expect((await readyPhoto(small, PHOTO_TYPES)).file).toBe(small);
    expect(canvases).toEqual([]);

    // Still too large at the first two sizes.
    written = (width) => width > 900 ? 2 * MB + 1 : 2 * MB;
    const { file, name } = await readyPhoto(fileOf("IMG_1.jpeg", "image/jpeg", 2 * MB + 1), PHOTO_TYPES);
    expect(canvases).toEqual([{ width: 1800, height: 2400, type: "image/jpeg" }, { width: 1350, height: 1800, type: "image/jpeg" }, { width: 900, height: 1200, type: "image/jpeg" }]);
    expect([file.name, file.type, file.size, name]).toEqual(["IMG_1.jpg", "image/jpeg", 2 * MB, "IMG_1.jpeg"]);
  });

  it("keeps the see-through parts of a PNG, also where the browser cannot write WebP", async () => {
    expect((await readyPhoto(fileOf("a.png", "image/png", 3 * MB), PHOTO_TYPES)).file.name).toBe("a.webp");
    writesAs = () => "image/png";
    const { file } = await readyPhoto(fileOf("a.png", "image/png", 3 * MB), PHOTO_TYPES);
    expect([file.name, file.type]).toEqual(["a.png", "image/png"]);
  });

  it("turns an iPhone's HEIC into JPEG where the browser opens it, and says so where it does not", async () => {
    const heic = fileOf("IMG_2.HEIC", "");
    const { file } = await readyPhoto(heic, PHOTO_TYPES);
    expect([file.name, file.type]).toEqual(["IMG_2.jpg", "image/jpeg"]);
    opens = false;
    await expect(readyPhoto(heic, PHOTO_TYPES)).rejects.toThrow("This browser cannot open IMG_2.HEIC. Choose a JPG, PNG or WebP file.");
  });

  it("never redraws an SVG or ICO, and takes them only for the shop's own pictures", async () => {
    const svg = fileOf("logo.svg", "image/svg+xml", 2 * MB);
    expect((await readyPhoto(svg, PICTURE_TYPES)).file).toBe(svg);
    await expect(readyPhoto(fileOf("icon.ico", "image/x-icon", 2 * MB + 1), PICTURE_TYPES)).rejects.toThrow("icon.ico is too large.");
    await expect(readyPhoto(svg, PHOTO_TYPES)).rejects.toThrow("logo.svg cannot be used here.");
    expect(canvases).toEqual([]);
  });

  it("is refused by name when it is no photo, is damaged or stays too large", async () => {
    await expect(readyPhoto(fileOf("hinnasto.pdf", "application/pdf"), PHOTO_TYPES)).rejects.toThrow("hinnasto.pdf is not a photo. Choose a JPG, PNG or WebP file.");
    written = () => 3 * MB;
    await expect(readyPhoto(fileOf("huge.jpg", "image/jpeg", 9 * MB), PHOTO_TYPES)).rejects.toThrow("huge.jpg is too large.");
    opens = false;
    await expect(readyPhoto(fileOf("bad.jpg", "image/jpeg"), PHOTO_TYPES)).rejects.toThrow("bad.jpg did not open.");
  });
});

describe("photos of a product", () => {
  it("adds a photo with the product's names as its texts", async () => {
    const redraw = await openProduct();
    await pick(fileOf("a.jpg", "image/jpeg"));
    expect([field("altFi").value, field("altEn").value]).toEqual(["Mustikka", "Blueberry"]);
    await type("altEn", " ");
    await press("Add photo");
    expect(writes).toEqual([]);
    expect(document.activeElement).toBe(field("altEn"));
    await type("altEn", "Blueberries in a crate ");
    await press("Add photo");
    expect(sent).toEqual([{ productId: "blue", altFi: "Mustikka", altEn: "Blueberries in a crate", file: "a.jpg" }]);
    expect(text("[role=dialog]")).toBe("");
    await redraw();
    expect(text("[data-photo]")).toContain("Main photo");
  });

  it("keeps the texts after a failure and sends again only what did not arrive", async () => {
    await openProduct();
    await pick(fileOf("a.jpg", "image/jpeg", 77));
    await type("altFi", "Mustikoita");
    next = "offline";
    await press("Add photo");
    expect(text("[role=dialog] [role=alert]")).toBe("The photo was not sent. The connection failed. Your texts are kept.");
    expect(field("altFi").value).toBe("Mustikoita");
    next = "lost";
    await press("Try again");
    expect(sent).toHaveLength(1);
    await press("Try again");
    // The second try had arrived, so the third sends nothing.
    expect(sent).toHaveLength(1);
    expect(photos).toHaveLength(1);
    expect(document.querySelector("[role=dialog]")).toBeNull();
  });

  it("names a file it cannot use and leaves the rest as it is", async () => {
    await openProduct();
    await pick(fileOf("hinnasto.pdf", "application/pdf"));
    expect(text(".ui-photos [role=alert]")).toBe("hinnasto.pdf is not a photo. Choose a JPG, PNG or WebP file.");
    expect(document.querySelector("[role=dialog]")).toBeNull();
    await pick(fileOf("a.jpg", "image/jpeg"));
    expect(document.querySelector(".ui-photos [role=alert]")).toBeNull();
  });

  it("moves a photo and keeps the focus on it", async () => {
    photos = [photo("a", true), photo("b"), photo("c")];
    await openProduct();
    expect((control("Move photo 1 left") as HTMLButtonElement).disabled).toBe(true);
    await press("Move photo 1 right");
    expect(shown()).toEqual(["b", "a", "c"]);
    expect(focused()).toBe("Move photo 2 right");
    await press("Move photo 2 right");
    expect(shown()).toEqual(["b", "c", "a"]);
    // It cannot go further, so the focus is on the way back.
    expect(focused()).toBe("Move photo 3 left");
    await press("Make main: photo 1");
    expect(photos.find(({ isPrimary }) => isPrimary)?.attachmentId).toBe("b");
  });

  it("asks which photo takes the place of the main one, and only then", async () => {
    photos = [photo("a", true), photo("b"), photo("c")];
    await openProduct();
    await press("Remove photo 1");
    await act(async () => document.querySelector<HTMLInputElement>('[role=alertdialog] input[value="c"]')!.click());
    await press("Remove photo");
    expect(writes).toEqual(["DELETE media?attachmentId=a&replacementAttachmentId=c"]);
  });

  it("removes another photo, and the only one, without a choice", async () => {
    photos = [photo("a", true), photo("b")];
    const redraw = await openProduct();
    await press("Remove photo 2");
    expect(document.querySelector("[role=alertdialog] input")).toBeNull();
    await press("Remove photo");
    await redraw();
    await press("Remove photo 1");
    expect(text("[role=alertdialog]")).toContain("The product then has no photo.");
    await press("Remove photo");
    expect(writes).toEqual(["DELETE media?attachmentId=b", "DELETE media?attachmentId=a"]);
  });

  it("says why a photo stayed", async () => {
    photos = [photo("a", true), photo("b")];
    await openProduct();
    await press("Remove photo 1");
    next = Response.json({ code: "STALE_VERSION", message: "The main photo has changed. Look at the photos again." }, { status: 409 });
    await press("Remove photo");
    expect(text(".ui-photos [role=alert]")).toContain("The photo was not removed. The main photo has changed. Look at the photos again.");
  });

  it("changes the text of a photo", async () => {
    photos = [photo("a", true)];
    await openProduct();
    await press("Edit the text of photo 1");
    await type("altFi", "Uusi");
    await press("Save");
    expect([photos[0].altFi, photos[0].altEn]).toEqual(["Uusi", "a en"]);
  });

  it("offers no fifth photo", async () => {
    photos = ["a", "b", "c", "d"].map((id, index) => photo(id, index === 0));
    await openProduct();
    expect(control("Choose a photo")).toBeUndefined();
    expect(text(".ui-photos")).toContain("This product has all 4 photos. Remove one to add another.");
  });

  it("puts the place for more photos beside one or two, and below three", async () => {
    const beside = () => document.querySelector(".ui-photos-row > .ui-photos-drop")!.parentElement!.getAttribute("data-beside");
    for (const [count, expected] of [[1, "1"], [2, "2"], [3, null]] as const) {
      photos = ["a", "b", "c"].slice(0, count).map((id, index) => photo(id, index === 0));
      await openProduct();
      expect(beside(), String(count)).toBe(expected);
    }
    photos = [photo("a", true)];
    await openProduct({ phone: true });
    expect(document.querySelector("[data-beside]")).toBeNull();
  });

  it("only shows the photos without the permission", async () => {
    photos = [photo("a", true), photo("b")];
    await openProduct({ canEdit: false });
    expect(shown()).toEqual(["a", "b"]);
    expect(document.querySelector(".ui-photos :is(button, input)")).toBeNull();
  });

  it("offers the camera on a phone and keeps the texts when the photo is taken again", async () => {
    await openProduct({ phone: true });
    await press("Add a photo");
    await press("Take a photo");
    expect(document.querySelector('input[aria-label="Take a photo"]')!.getAttribute("capture")).toBe("environment");
    await pick(fileOf("one.jpg", "image/jpeg"), "Take a photo");
    await type("altEn", "On a bog");
    await press("Take again");
    await pick(fileOf("two.jpg", "image/jpeg"), "Take a photo");
    await press("Add photo");
    expect(sent).toEqual([{ productId: "blue", altFi: "Mustikka", altEn: "On a bog", file: "two.jpg" }]);
  });
});

describe("pictures of the shop", () => {
  it("offers only the logo, until the shop shows more", async () => {
    await render(createElement(ShopPhotos, { canEdit: true }));
    expect([...document.querySelectorAll("h3")].map((item) => item.textContent)).toEqual(["Logo"]);
    expect(control("Remove the logo")).toBeUndefined();
    // The same leaf as in the menu.
    expect(document.querySelectorAll('.ui-shop-photos [role=img][aria-label="The leaf"] > .admin-brand-mark > i')).toHaveLength(3);
  });

  it("does not show the leaf for a logo that is loading or did not load (#1118)", async () => {
    const leaf = () => document.querySelector('[aria-label="The leaf"]');
    let answer: (response: Response) => void = () => {};
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await render(createElement(ShopPhotos, { canEdit: true }));
    expect(leaf()).toBeNull();
    expect(document.querySelector(".ui-shop-photos [role=status]")!.textContent).toBe("Loading the logo");
    await act(async () => answer(new Response("", { status: 500 })));
    expect(leaf()).toBeNull();
    expect(document.querySelector(".ui-shop-photos li")!.textContent).toContain("Not loaded");
    await press("Try again");
    expect(leaf()).not.toBeNull();
    // Nor after a change, when the shop may have a logo now.
    await press("Replace the logo");
    await pick(fileOf("icon.svg", "image/svg+xml"), "Choose a picture");
    vi.mocked(fetch).mockImplementationOnce(server).mockImplementationOnce(async () => new Response("", { status: 500 }));
    await press("Replace");
    expect(leaf()).toBeNull();
    expect(control("Try again")).toBeDefined();
  });

  it("replaces and removes the logo", async () => {
    pages.logo = photo("old");
    await render(createElement(ShopPhotos, { canEdit: true }));
    await press("Replace the logo");
    await pick(fileOf("icon.svg", "image/svg+xml"), "Choose a picture");
    expect(field("altEn").value).toBe("old en");
    await press("Replace");
    expect(sent).toEqual([{ pageKey: "logo", altFi: "old fi", altEn: "old en", file: "icon.svg" }]);
    await press("Remove the logo");
    await press("Remove");
    expect(writes.at(-1)).toBe("DELETE media?attachmentId=new1");
  });

  it("only shows them without the permission", async () => {
    pages.logo = photo("old");
    await render(createElement(ShopPhotos, { canEdit: false }));
    expect(document.querySelector('img[src*="old"]')).not.toBeNull();
    expect(document.querySelector(".ui-shop-photos :is(button, input)")).toBeNull();
  });
});
