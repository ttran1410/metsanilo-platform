// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => navigation.params,
  useRouter: () => ({ replace: vi.fn() }),
}));

import { MasterAuditWorkspace } from "@/app/admin/audit/master-audit-workspace";
import { formatAuditActionTitle, type FormattedAuditItem } from "@/domain/audit";

const initialData = {
  items: [], total: 0, page: 1, limit: 20, totalPages: 1, actors: [],
  metrics: { highRisk: 2, sensitiveEdits: 3, opsActions: 4, failedLogins: 0, total7Days: 9 },
};

describe("Audit seven-day quick filters", () => {
  let container: HTMLDivElement;
  let root: Root;
  let requests: URLSearchParams[];

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    requests = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (path) => {
      requests.push(new URL(String(path), "http://localhost").searchParams);
      return new Response(JSON.stringify({ data: initialData }));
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

  async function render(query: string) {
    navigation.params = new URLSearchParams(query);
    await act(async () => root.render(createElement(MasterAuditWorkspace, { initialData })));
  }

  function chip(label: string) {
    return [...container.querySelectorAll("button")].find((button) => button.textContent?.includes(label))!;
  }

  it.each([
    ["dateRange=all&page=3", "High risk", "HIGH"],
    ["dateRange=24h", "Sensitive edits", "MEDIUM"],
    ["dateRange=30d&severity=STANDARD", "Ops actions", "STANDARD"],
  ])("from %s, %s applies the last seven days with its severity on page 1", async (query, label, severity) => {
    await render(query);
    expect(chip(label).getAttribute("aria-pressed")).toBe("false");

    await act(async () => chip(label).click());

    expect(Object.fromEntries(requests.at(-1)!)).toMatchObject({ severity, dateRange: "7d", page: "1" });
    expect(chip(label).getAttribute("aria-pressed")).toBe("true");
  });

  it("clears only the severity when the active chip is clicked again", async () => {
    await render("severity=HIGH");
    expect(chip("High risk").getAttribute("aria-pressed")).toBe("true");

    await act(async () => chip("High risk").click());

    expect(Object.fromEntries(requests.at(-1)!)).toMatchObject({ severity: "ALL", dateRange: "7d" });
    expect(chip("High risk").getAttribute("aria-pressed")).toBe("false");
  });
});

describe("Audit action icons", () => {
  it.each(["payment_method.enabled", "payment_method.disabled", "payment_method.deleted"])("shows the settings icon for %s, not the general one (#811)", async (action) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    navigation.params = new URLSearchParams();
    const { title, icon } = formatAuditActionTitle(action);
    const item: FormattedAuditItem = {
      id: "a1", actor: "system", actorInfo: { name: "System", type: "SYSTEM" }, action, actionTitle: title, actionIcon: icon, entityType: "shop_payment_method", entityId: "MOBILEPAY",
      targetInfo: { label: "Payment method" }, detailsJson: "{}", createdAt: "2026-12-01T10:00:00.000Z", severity: "STANDARD", category: "SYSTEM", diff: { summary: "Changed" },
    };
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(createElement(MasterAuditWorkspace, { initialData: { ...initialData, items: [item], total: 1 } })));
    const actionCell = container.querySelector("tbody td:nth-child(3)")!;
    expect(actionCell.textContent).toContain(title);
    expect(actionCell.querySelector(".lucide-settings")).not.toBeNull();
    expect(actionCell.querySelector(".lucide-activity")).toBeNull();
    await act(async () => root.unmount());
  });
});
