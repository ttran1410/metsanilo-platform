// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AdminButton, AdminField, AdminHelp, AdminIconButton } from "@/app/admin/ui/admin-controls";

let container: HTMLDivElement;
let root: Root;
const render = (node: ReactNode) => act(async () => root.render(node));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  // happy-dom has no popovers.
  HTMLElement.prototype.showPopover = function show() { this.dataset.open = ""; };
  HTMLElement.prototype.hidePopover = function hide() { delete this.dataset.open; };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it("sends a form once while it is saving, and keeps the focus on the button", async () => {
  const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
  const form = (saving: boolean) => <form onSubmit={onSubmit}><AdminButton type="submit" kind="main" saving={saving}>Save changes</AdminButton></form>;
  await render(form(false));
  const button = container.querySelector("button")!;
  button.focus();
  await act(async () => button.click());
  await render(form(true));
  await act(async () => button.click());

  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(button.textContent).toBe("Saving…");
  expect(document.activeElement).toBe(button);
});

it("ties the label, hint and error to the control", async () => {
  await render(<AdminField label="Postcode" hint="Five digits" error="Enter 5 digits.">{(control) => <input {...control} />}</AdminField>);
  const input = container.querySelector("input")!;
  expect(container.querySelector("label")!.htmlFor).toBe(input.id);
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(input.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)!.textContent)).toEqual(["Enter 5 digits.", "Five digits"]);

  await render(<AdminField label="Postcode">{(control) => <input {...control} />}</AdminField>);
  expect(input.hasAttribute("aria-invalid")).toBe(false);
  expect(input.hasAttribute("aria-describedby")).toBe(false);
});

it("names an icon button and hides the name again with Escape", async () => {
  await render(<AdminIconButton label="Edit" icon={createElement("svg")} />);
  const button = container.querySelector("button")!;
  const tooltip = container.querySelector<HTMLElement>("[role=tooltip]")!;
  expect(button.getAttribute("aria-label")).toBe("Edit");
  await act(async () => button.parentElement!.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" })));
  expect(tooltip.dataset.open).toBe("");
  await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  expect(tooltip.dataset.open).toBeUndefined();
});

it("opens an explanation with a tap or keyboard focus, and closes it with a tap elsewhere", async () => {
  await render(<AdminHelp about="litres left" text="Capacity minus reserved." />);
  const button = container.querySelector("button")!;
  const tooltip = container.querySelector<HTMLElement>("[role=tooltip]")!;
  expect(document.getElementById(button.getAttribute("aria-describedby")!)).toBe(tooltip);
  await act(async () => button.click());
  expect(tooltip.dataset.open).toBe("");
  await act(async () => document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" })));
  expect(tooltip.dataset.open).toBeUndefined();

  await act(async () => button.focus());
  expect(tooltip.dataset.open).toBe("");
});
