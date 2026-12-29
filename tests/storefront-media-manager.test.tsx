// @vitest-environment happy-dom
import { existsSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StorefrontMediaManager } from "@/app/admin/settings/storefront-media";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ data: [] })));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function render(canManageMedia: boolean) {
  await act(async () => root.render(createElement(StorefrontMediaManager, { canReadMedia: true, canManageMedia })));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

describe("storefront media manager outside Settings (#603)", () => {
  it("loads the three storefront images and keeps them read-only without media.write", async () => {
    await render(false);
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url)).sort()).toEqual([
      "/api/admin/media?pageKey=about-us", "/api/admin/media?pageKey=hero", "/api/admin/media?pageKey=how-it-works",
    ]);
    expect(container.textContent).toContain("View only");
    expect([...container.querySelectorAll<HTMLInputElement>('input[type="file"]')].every((input) => input.disabled)).toBe(true);
  });

  it("shows a default picture that exists when nothing was uploaded", async () => {
    await render(false);
    const pictures = [...container.querySelectorAll("img")].map((image) => image.getAttribute("src"));
    expect(pictures).toHaveLength(3);
    for (const picture of pictures) expect(existsSync(`public${picture}`), String(picture)).toBe(true);
  });

  it("lets media writers upload", async () => {
    await render(true);
    expect(container.textContent).not.toContain("View only");
    expect([...container.querySelectorAll<HTMLInputElement>('input[type="file"]')].some((input) => !input.disabled)).toBe(true);
  });
});
