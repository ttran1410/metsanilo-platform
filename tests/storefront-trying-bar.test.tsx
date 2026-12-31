// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TryingBar } from "@/app/[locale]/_shop/trying-bar";

let root: Root;
const reload = vi.fn();
const request = vi.fn<typeof fetch>();
const stop = () => act(async () => document.querySelector("button")!.click());

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  reload.mockReset();
  request.mockReset();
  vi.stubGlobal("fetch", request);
  vi.spyOn(window.location, "reload").mockImplementation(reload);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<TryingBar name="Nordic ink" locale="en" />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([200, 401, 403])("stops the try-out and loads the page again (answer %i)", async (status) => {
  request.mockResolvedValue(new Response(null, { status }));
  await stop();
  expect(request.mock.calls).toEqual([["/api/admin/storefront-theme/try", { method: "DELETE" }]]);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("says when it did not stop, and can be pressed again", async () => {
  request.mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(new Response(null, { status: 500 })).mockResolvedValueOnce(new Response(null, { status: 200 }));
  for (const failed of ["no connection", "server error"]) {
    await stop();
    expect(document.querySelector("[role=alert]")?.textContent, failed).toContain("The try-out did not stop");
    expect(reload).not.toHaveBeenCalled();
  }
  await stop();
  expect(reload).toHaveBeenCalledTimes(1);
});
