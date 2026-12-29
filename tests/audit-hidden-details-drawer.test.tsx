// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { DiffInspectorDrawer } from "@/app/admin/audit/diff-inspector-drawer";
import type { FormattedAuditItem } from "@/domain/audit";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = (diff: FormattedAuditItem["diff"]): FormattedAuditItem => ({
  id: "entry", actor: "system", actorInfo: { name: "System", type: "SYSTEM" }, action: "order.updated", actionTitle: "Order updated", actionIcon: "Activity",
  entityType: "order", entityId: "order-1", targetInfo: { label: "Order #REF-1" }, detailsJson: "{}", createdAt: "2026-12-01T10:00:00.000Z", severity: "STANDARD", category: "ORDERS", diff,
});
function show(diff: FormattedAuditItem["diff"]) {
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<DiffInspectorDrawer item={item(diff)} onClose={() => {}} />));
  const text = container.textContent!;
  act(() => root.unmount());
  return text;
}

// #1051: hidden details must not read as "nothing changed".
it("says details are hidden, not that nothing changed", () => {
  const hidden = show({ summary: "Details are hidden.", hidden: true });
  expect(hidden).toContain("Details are hidden.");
  expect(hidden).not.toContain("No state modification diff detected");
  expect(hidden).not.toContain("RAW EVENT PAYLOAD");
  const open = show({ summary: "Note added" });
  expect(open).toContain("No state modification diff detected");
  expect(open).toContain("RAW EVENT PAYLOAD");
});
