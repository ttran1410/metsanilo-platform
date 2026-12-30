// @vitest-environment happy-dom
import { act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminConnectionBar, checkAdminConnection } from "@/app/admin/ui/admin-connection-bar";
import { AdminNote, AdminToastRegion, showAdminToast } from "@/app/admin/ui/admin-messages";
import { AdminConfirmDialog } from "@/app/admin/ui/primitives";
import { shownText } from "./shown-text";

let container: HTMLDivElement;
let root: Root;
const render = (node: ReactNode) => act(async () => root.render(node));
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const text = () => container.textContent ?? "";
const button = (name: string) => [...container.querySelectorAll("button")].find((item) => (item.getAttribute("aria-label") ?? shownText(item)) === name);
const pointer = (type: "pointerover" | "pointerout") => act(async () => container.querySelector(".ui-toast")!.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "mouse" })));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-28T10:00:00+02:00") });
  window.localStorage.clear();
  HTMLElement.prototype.showPopover = () => {};
  HTMLElement.prototype.hidePopover = () => {};
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await pass(60_000);
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("toast", () => {
  it("leaves after 10 seconds, counted anew for the next message", async () => {
    await render(<AdminToastRegion />);
    expect(container.querySelector("[role=status]")).not.toBeNull();
    await act(async () => showAdminToast("Order confirmed"));
    await pass(9_000);
    expect(text()).toContain("Order confirmed");
    await act(async () => showAdminToast("Product saved"));
    await pass(9_900);
    expect(text()).toContain("Product saved");
    expect(text()).not.toContain("Order confirmed");
    await pass(200);
    expect(text()).toBe("");
  });

  it("waits while pointed at and while focused, then uses the time that was left", async () => {
    await render(<AdminToastRegion />);
    await act(async () => showAdminToast("Order confirmed"));
    await pass(6_000);
    await pointer("pointerover");
    await pass(30_000);
    await act(async () => button("Close message")!.focus());
    await pointer("pointerout");
    await pass(30_000);
    expect(text()).toContain("Order confirmed");
    await act(async () => button("Close message")!.blur());
    await pass(3_900);
    expect(text()).toContain("Order confirmed");
    await pass(200);
    expect(text()).toBe("");
  });

  it("closes with its button and gives the focus back", async () => {
    await render(<><button type="button">Save</button><AdminToastRegion /></>);
    button("Save")!.focus();
    await act(async () => showAdminToast("Saved"));
    await act(async () => button("Close message")!.focus());
    await act(async () => button("Close message")!.click());
    expect(container.querySelector(".ui-toast")).toBeNull();
    expect(document.activeElement).toBe(button("Save"));
  });
});

describe("notes", () => {
  const close = () => act(async () => button("Close message")!.click());
  /** As after opening the page again. */
  const reopen = async (node: ReactNode) => { await render(null); await render(node); };

  it("keeps information closed until its text changes, without storing the text", async () => {
    await render(<AdminNote kind="information" id="prices" text="Aino keeps the old price." />);
    await close();
    expect(text()).toBe("");
    vi.setSystemTime(new Date("2027-03-01T10:00:00+02:00"));
    await reopen(<AdminNote kind="information" id="prices" text="Aino keeps the old price." />);
    expect(text()).toBe("");
    expect(JSON.stringify({ ...window.localStorage })).not.toContain("Aino");
    await reopen(<AdminNote kind="information" id="prices" text="Aino gets the new price." />);
    expect(text()).toContain("new price");
  });

  it("brings a warning back the next day, and closes only that one", async () => {
    const notes = <><AdminNote kind="warning" id="text:blueberry" text="English text missing." /><AdminNote kind="warning" id="text:raspberry" text="English text missing." /></>;
    await render(notes);
    await close();
    expect(container.querySelectorAll(".ui-note")).toHaveLength(1);
    vi.setSystemTime(new Date("2026-12-28T23:30:00+02:00"));
    await reopen(notes);
    expect(container.querySelectorAll(".ui-note")).toHaveLength(1);
    vi.setSystemTime(new Date("2026-12-29T10:00:00+02:00"));
    await reopen(notes);
    expect(container.querySelectorAll(".ui-note")).toHaveLength(2);
  });

  it("offers no close button on a message that blocks a step", async () => {
    await render(<><AdminNote kind="blocking-warning" text="Set the fee first." /><AdminNote kind="blocking-error" text="Not saved." /></>);
    expect(container.querySelector("button")).toBeNull();
    expect(container.querySelector("[role=alert]")!.textContent).toContain("Not saved.");
  });
});

it("shows the connection bar until the server answers again, even with an error", async () => {
  const request = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
  await render(<AdminConnectionBar />);
  expect(text()).toBe("");
  await act(async () => window.dispatchEvent(new Event("offline")));
  expect(text()).toContain("No connection since");
  await act(async () => button("Try now")!.click());
  expect(text()).toContain("No connection since");
  request.mockResolvedValue(new Response("{}", { status: 503 }));
  await pass(15_000);
  expect(text()).toBe("");
});

it("lets the newest connection check decide", async () => {
  let failFirst = () => {};
  vi.spyOn(globalThis, "fetch").mockImplementationOnce(() => new Promise((_resolve, reject) => { failFirst = () => reject(new TypeError("Failed to fetch")); })).mockResolvedValue(new Response("{}"));
  await render(<AdminConnectionBar />);
  await act(async () => { void checkAdminConnection(); await checkAdminConnection(); failFirst(); });
  expect(text()).toBe("");
});

describe("confirmation", () => {
  function Example({ onConfirm = () => {} }: { onConfirm?: () => Promise<void> | void }) {
    const [open, setOpen] = useState(false);
    const [reason, setReason] = useState("");
    return <><button type="button" onClick={() => setOpen(true)}>Open</button><AdminConfirmDialog open={open} title="Cancel order?" confirmLabel="Cancel order" onCancel={() => setOpen(false)} onConfirm={onConfirm}><select aria-label="What happened" /><button type="button" onClick={() => setReason(`${reason}x`)}>Type</button></AdminConfirmDialog></>;
  }
  const open = async () => { button("Open")!.focus(); await act(async () => button("Open")!.click()); };

  it("keeps the focus where the person works, and returns it after Escape", async () => {
    await render(<Example />);
    await open();
    expect(document.activeElement).toBe(container.querySelector("select"));
    button("Type")!.focus();
    await act(async () => button("Type")!.click());
    expect(document.activeElement).toBe(button("Type"));
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(container.querySelector("[role=alertdialog]")).toBeNull();
    expect(document.activeElement).toBe(button("Open"));
  });

  it("runs once and stays open while it is working", async () => {
    let finish = () => {};
    const onConfirm = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    await render(<Example onConfirm={onConfirm} />);
    await open();
    await act(async () => button("Cancel order")!.click());
    await act(async () => button("Saving…")!.click());
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(container.querySelector("[role=alertdialog]")).not.toBeNull();
    await act(async () => finish());
  });
});

describe("the support ID of a failure (#1115)", () => {
  it("is under Details, and only when the answer had one", async () => {
    await render(<AdminNote kind="blocking-error" title="Not saved." text="Try again." />);
    expect(container.querySelector("details")).toBeNull();
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await render(<AdminNote kind="blocking-error" title="Not saved." text="Try again." supportId="note-7f3a" />);
    expect(container.querySelector("details")!.open).toBe(false);
    expect(container.querySelector("summary")?.textContent).toBe("Details");
    await act(async () => button("Copy support ID")!.click());
    expect(writeText).toHaveBeenCalledWith("note-7f3a");
    expect(button("Copied")).toBeDefined();
    vi.unstubAllGlobals();
  });
});
