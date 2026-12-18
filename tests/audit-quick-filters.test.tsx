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
