// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FormattedAuditItem } from "@/domain/audit";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
}));

import { MasterAuditWorkspace } from "@/app/admin/audit/master-audit-workspace";

const metrics = { highRisk: 1, sensitiveEdits: 1, opsActions: 1, failedLogins: 0, total7Days: 3 };

function auditPage(label: string, total: number) {
  const item: FormattedAuditItem = {
    id: label, actor: "system", actorInfo: { name: "System / Webhook", type: "SYSTEM" }, action: "order.updated", actionTitle: "Record updated", actionIcon: "Pencil",
    entityType: "order", entityId: "ord-1", targetInfo: { label }, detailsJson: "{}", createdAt: "2026-12-01T10:00:00.000Z",
    severity: "STANDARD", category: "ORDERS", diff: { summary: label },
  };
  return { items: [item], total, page: 1, limit: 20, totalPages: 1, actors: [{ value: "system", label: "System" }], metrics };
}

describe("Audit workspace request ordering", () => {
  let container: HTMLDivElement;
  let root: Root;
  let pending: { url: string; signal?: AbortSignal | null; resolve: (response: Response) => void; reject: (error: unknown) => void }[];

  beforeEach(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    pending = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((path, init) =>
      new Promise<Response>((resolve, reject) => pending.push({ url: String(path), signal: init?.signal, resolve, reject })));
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(createElement(MasterAuditWorkspace, { initialData: auditPage("Initial Target", 1) })));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  async function clickChip(label: string) {
    const chip = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes(label));
    await act(async () => chip!.click());
  }

  const ok = (label: string, total: number) => new Response(JSON.stringify({ data: auditPage(label, total) }));

  it("keeps the latest filter's results when an older response arrives last", async () => {
    await clickChip("High risk");
    await clickChip("Sensitive edits");
    expect(pending.map((request) => new URL(request.url, "http://localhost").searchParams.get("severity"))).toEqual(["HIGH", "MEDIUM"]);
    expect(pending[0].signal?.aborted).toBe(true);

    await act(async () => pending[1].resolve(ok("Medium Target", 7)));
    await act(async () => pending[0].resolve(ok("High Target", 42)));

    expect(container.textContent).toContain("Medium Target");
    expect(container.textContent).toContain("7 records");
    expect(container.textContent).not.toContain("High Target");
    expect(container.textContent).not.toContain("Updating…");
  });

  it("does not let an obsolete failure or completion change the latest request's state", async () => {
    await clickChip("High risk");
    await clickChip("Sensitive edits");

    await act(async () => pending[0].reject(new DOMException("Aborted", "AbortError")));
    expect(container.textContent).not.toContain("Network error");
    expect(container.textContent).toContain("Updating…");

    await act(async () => pending[1].resolve(ok("Medium Target", 7)));
    expect(container.textContent).toContain("Medium Target");
    expect(container.textContent).not.toContain("Updating…");
  });

  it("does not let an obsolete success hide the latest request's error", async () => {
    await clickChip("High risk");
    await clickChip("Sensitive edits");

    await act(async () => pending[1].reject(new TypeError("Failed to fetch")));
    await act(async () => pending[0].resolve(ok("High Target", 42)));

    expect(container.textContent).toContain("Network error fetching audit entries.");
    expect(container.textContent).not.toContain("High Target");
  });
});
