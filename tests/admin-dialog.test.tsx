// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shownText } from "./shown-text";

import { AdminButton, AdminHelp } from "@/app/admin/ui/admin-controls";
import { AdminConfirmDialog, AdminDialog } from "@/app/admin/ui/primitives";

let container: HTMLDivElement;
let root: Root;
const closed = vi.fn();

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  closed.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

const dialogs = () => [...container.querySelectorAll<HTMLElement>("[aria-modal=true]")];
const titles = () => dialogs().map((dialog) => dialog.querySelector("h2")!.textContent);
const button = (name: string) => [...container.querySelectorAll("button")].filter((element) => (element.getAttribute("aria-label") ?? shownText(element)) === name).at(-1)!;
const press = (name: string) => act(async () => { button(name).focus(); button(name).click(); });
const key = async (name: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { ...init, key: name, bubbles: true, cancelable: true });
  await act(async () => { (document.activeElement ?? document.body).dispatchEvent(event); });
  return event;
};
const clickOutside = async () => {
  const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  await act(async () => { dialogs().at(-1)!.parentElement!.dispatchEvent(event); });
  return event;
};
const field = (name: string) => container.querySelector<HTMLInputElement>(`[name=${name}]`)!;
const type = (name: string, value: string) => act(async () => {
  field(name).focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(name), value);
  field(name).dispatchEvent(new Event("input", { bubbles: true }));
});

function Fields() {
  const [name, setName] = useState("");
  const [own, setOwn] = useState(false);
  const [reason, setReason] = useState("start");
  const [day, setDay] = useState(true);
  return <>
    <input name="name" value={name} onChange={(event) => setName(event.target.value)} />
    <input name="own" type="checkbox" checked={own} onChange={(event) => setOwn(event.target.checked)} />
    {own && <input name="reason" value={reason} onChange={(event) => setReason(event.target.value)} />}
    <button type="button" aria-pressed={day} onClick={() => setDay(!day)}>Monday</button>
    <button type="button" onClick={() => setName("Example")}>Use the example</button>
  </>;
}
function Page({ children = <Fields />, ...dialog }: Partial<Parameters<typeof AdminDialog>[0]> & { children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const close = () => { closed(); setOpen(false); };
  return <><button type="button" onClick={() => setOpen(true)}>Open</button>{open && <AdminDialog title="New product" onClose={close} onSubmit={close} actions={<AdminButton type="submit" kind="main">Save</AdminButton>} {...dialog}>{children}</AdminDialog>}</>;
}
async function open(page: ReactNode = <Page />) {
  await act(async () => root.render(page));
  await press("Open");
}

const ways: Array<[string, () => Promise<unknown>]> = [["Escape", () => key("Escape")], ["a click outside", clickOutside], ["the close button", () => press("Close")], ["Cancel", () => press("Cancel")]];

describe("a popup with a form (#1110)", () => {
  it.each(ways)("asks before %s drops what was typed, and keeps it or closes", async (_name, leave) => {
    await open();
    await type("name", "Strawberry");
    await leave();
    expect(titles()).toEqual(["New product", "Leave without saving?"]);
    expect(document.activeElement?.textContent).toBe("Stay here");

    await press("Stay here");
    expect(titles()).toEqual(["New product"]);
    expect(field("name").value).toBe("Strawberry");
    expect(dialogs()[0].contains(document.activeElement)).toBe(true);
    expect(closed).not.toHaveBeenCalled();

    await leave();
    await press("Leave and lose it");
    expect(titles()).toEqual([]);
    expect(closed).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(button("Open"));
  });

  it.each(ways)("closes at once by %s when nothing changed", async (_name, leave) => {
    await open();
    await leave();
    expect(titles()).toEqual([]);
    expect(document.activeElement).toBe(button("Open"));
  });

  it("closes at once when a change was taken back", async () => {
    await open();
    await type("name", "S");
    await type("name", "");
    await press("Monday");
    await press("Monday");
    await act(async () => field("own").click());
    await act(async () => field("own").click());
    await key("Escape");
    expect(titles()).toEqual([]);
  });

  it.each<[string, () => Promise<unknown>]>([
    ["a tick box", () => act(async () => field("own").click())],
    ["a pressed button", () => press("Monday")],
    ["a button that fills a field", () => press("Use the example")],
  ])("notices %s", async (_name, change) => {
    await open();
    await change();
    await key("Escape");
    expect(titles()).toContain("Leave without saving?");
  });

  it("does not take a field that came later for a change", async () => {
    const Later = () => { const [loaded, setLoaded] = useState(false); return <>{loaded && <input name="late" defaultValue="From the server" />}<button type="button" onClick={() => setLoaded(true)}>Load</button></>; };
    await open(<Page><Later /></Page>);
    await press("Load");
    await key("Escape");
    expect(titles()).toEqual([]);
  });

  it("never asks after a save", async () => {
    await open();
    await type("name", "Strawberry");
    await press("Save");
    expect(titles()).toEqual([]);
    expect(closed).toHaveBeenCalledOnce();
  });

  it("closes at once without a main button, such as a search", async () => {
    await open(<Page actions={undefined} />);
    await type("name", "Maria");
    await key("Escape");
    expect(titles()).toEqual([]);
  });

  it("goes by what the caller knows, when it says so", async () => {
    await open(<Page unsaved />);
    await key("Escape");
    expect(titles()).toHaveLength(2);
    await press("Leave and lose it");
    await open(<Page unsaved={false} />);
    await type("name", "Strawberry");
    await key("Escape");
    expect(titles()).toEqual([]);
  });

  it("asks also by a cancel button of the popup's own", async () => {
    await open(<Page cancelLabel={null} actions={(close) => <><AdminButton onClick={close}>Keep open</AdminButton><AdminButton type="submit" kind="main">Save</AdminButton></>} />);
    await type("name", "Strawberry");
    await press("Keep open");
    expect(titles()).toHaveLength(2);
  });

  it("stays while a request runs", async () => {
    await open(<Page busy />);
    await type("name", "Strawberry");
    await key("Escape");
    await clickOutside();
    expect(titles()).toEqual(["New product"]);
  });
});

describe("layers (#1110)", () => {
  it("closes only the question with Escape, and keeps Tab inside it", async () => {
    await open();
    await type("name", "Strawberry");
    await key("Escape");
    const question = dialogs()[1];
    button("Close").focus();
    await key("Tab");
    expect(question.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.textContent).toBe("Leave and lose it");

    await key("Escape");
    expect(titles()).toEqual(["New product"]);
    expect(document.activeElement).toBe(field("name"));
  });

  it("closes only the confirmation that lies over a popup", async () => {
    const Both = () => {
      const [asking, setAsking] = useState(false);
      return <><Page><button type="button" onClick={() => setAsking(true)}>Delete</button></Page><AdminConfirmDialog open={asking} title="Delete it?" onCancel={() => setAsking(false)} onConfirm={() => {}} /></>;
    };
    await open(<Both />);
    await press("Delete");
    await key("Escape");
    expect(titles()).toEqual(["New product"]);
    await key("Escape");
    expect(titles()).toEqual([]);
  });

  it("keeps Shift+Tab inside from the title of a new step (#1285)", async () => {
    const Steps = () => { const [step, setStep] = useState(0); return <Page step={step}><button type="button" onClick={() => setStep(1)}>Next</button></Page>; };
    await open(<Steps />);
    await press("Next");
    expect(document.activeElement?.textContent).toBe("New product");
    await key("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(button("Close"));
  });

  it("skips a button that a phone hides, at the start and with Tab (#1289)", async () => {
    // The stylesheet hides a plain Cancel at phone width, which this test page does not load.
    const visible = vi.spyOn(HTMLElement.prototype, "checkVisibility").mockImplementation(function (this: HTMLElement) { return !this.classList.contains("ui-dialog-cancel-plain"); });
    await open(<Page actions={<><AdminButton>Copy</AdminButton><AdminButton type="submit" kind="main">Start empty</AdminButton></>}><p>No season yet.</p></Page>);
    expect(document.activeElement).toBe(button("Copy"));
    button("Close").focus();
    await key("Tab");
    expect(document.activeElement).toBe(button("Copy"));
    visible.mockRestore();
  });

  it("leaves Escape to a menu that used it", async () => {
    await open(<Page><button type="button" onKeyDown={(event) => event.preventDefault()}>Menu</button></Page>);
    button("Menu").focus();
    await key("Escape");
    expect(titles()).toEqual(["New product"]);
  });

  it("closes an open help text first, and the popup with the next Escape", async () => {
    await open(<Page><AdminHelp about="the target" text="What you want to pick." /></Page>);
    await press("About the target");
    await key("Escape");
    expect(titles()).toEqual(["New product"]);
    await key("Escape");
    expect(titles()).toEqual([]);
  });

  // Otherwise the browser takes the focus from the control that just got it.
  it("keeps the browser from moving the focus on a click outside", async () => {
    await open();
    expect((await clickOutside()).defaultPrevented).toBe(true);
  });
});

it("closes a popup that must be read only by its buttons (#1110)", async () => {
  await open(<Page mustRead cancelLabel={null}><p>First password</p></Page>);
  expect((await key("Escape")).defaultPrevented).toBe(true);
  await clickOutside();
  expect(titles()).toEqual(["New product"]);
  await press("Close");
  expect(titles()).toEqual([]);
});

it("has Cancel at the left edge in every popup on a computer (#1110)", async () => {
  await open(<><Page /><AdminConfirmDialog open title="Delete it?" onCancel={() => {}} onConfirm={() => {}} /></>);
  expect([...container.querySelectorAll(".ui-dialog-actions > .ui-dialog-cancel")].map(shownText)).toEqual(["Cancel", "Cancel"]);
  const css = readFileSync("src/app/admin/ui/admin-controls.css", "utf8");
  expect(css).toMatch(/@media \(min-width: 640px\) \{\s*\.ui-dialog-cancel:not\(:only-child\) \{ margin-right: auto; \}/);
});
