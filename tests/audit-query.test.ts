import { beforeEach, describe, expect, it, vi } from "vitest";

const { currentUser, hasUserPermission, getAdminAuditData, exportAuditEntries } = vi.hoisted(() => ({
  currentUser: vi.fn(),
  hasUserPermission: vi.fn(),
  getAdminAuditData: vi.fn(),
  exportAuditEntries: vi.fn(),
}));

vi.mock("@/db/client", () => ({ db: vi.fn(() => ({})) }));
vi.mock("@/lib/env", () => ({ env: () => ({ SHOP_ID: "shop-test" }) }));
vi.mock("@/domain/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/domain/access")>()),
  currentUser,
  hasUserPermission,
}));
vi.mock("@/domain/admin-audit-actions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/domain/admin-audit-actions")>()),
  getAdminAuditData,
}));
vi.mock("@/domain/audit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/domain/audit")>()),
  exportAuditEntries,
}));

import { GET as listAudit } from "@/app/api/admin/audit/route";
import { GET as exportAudit } from "@/app/api/admin/audit/export/route";
import { parseAuditExportQuery, parseAuditListQuery } from "@/domain/audit-query";

describe("audit query validation", () => {
  beforeEach(() => {
    currentUser.mockResolvedValue({ id: "usr-1", role: "ADMIN", shopId: "shop-test" });
    hasUserPermission.mockResolvedValue(true);
    getAdminAuditData.mockResolvedValue({ items: [] });
  });

  it("applies explicit defaults and accepts the q and legacy search aliases", () => {
    expect(parseAuditListQuery(new URLSearchParams())).toEqual({
      page: 1, limit: 15, search: "", view: "all", severity: "ALL", category: "ALL", actor: "ALL", dateRange: "all",
    });
    expect(parseAuditListQuery(new URLSearchParams("q=refund&search=old&page=3&limit=100&severity=HIGH&category=USERS&dateRange=24h"))).toMatchObject({
      search: "refund", page: 3, limit: 100, severity: "HIGH", category: "USERS", dateRange: "24h",
    });
    expect(parseAuditExportQuery(new URLSearchParams("search=legacy&format=json"))).toMatchObject({ search: "legacy", format: "json" });
  });

  it.each([
    ["page=Infinity", "page"],
    ["page=1.5", "page"],
    ["page=0", "page"],
    ["page=-2", "page"],
    ["page=10001", "page"],
    ["page=abc", "page"],
    ["limit=2.5", "limit"],
    ["limit=101", "limit"],
    ["severity=CRITICAL", "severity"],
    ["severity=high", "severity"],
    ["category=SECURITY", "category"],
    ["view=secrets", "view"],
    ["dateRange=90d", "dateRange"],
    ["actor=", "actor"],
  ])("rejects %s on the list route with a %s field error", async (query, field) => {
    const response = await listAudit(new Request(`http://localhost/api/admin/audit?${query}`));
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body).toMatchObject({ code: "VALIDATION_ERROR", correlationId: expect.any(String) });
    expect(body.fieldErrors).toHaveProperty(field);
    expect(getAdminAuditData).not.toHaveBeenCalled();
  });

  it.each([
    ["format=xlsx", "format"],
    ["severity=CRITICAL", "severity"],
    ["category=SECURITY", "category"],
    ["view=secrets", "view"],
    ["dateRange=forever", "dateRange"],
  ])("rejects %s on the export route instead of falling back", async (query, field) => {
    const response = await exportAudit(new Request(`http://localhost/api/admin/audit/export?${query}`));
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body).toMatchObject({ code: "VALIDATION_ERROR" });
    expect(body.fieldErrors).toHaveProperty(field);
    expect(exportAuditEntries).not.toHaveBeenCalled();
  });

  it("passes validated filters to the domain", async () => {
    const response = await listAudit(new Request("http://localhost/api/admin/audit?page=2&limit=20&severity=MEDIUM&actor=usr-2&q=refund"));
    expect(response.status).toBe(200);
    expect(getAdminAuditData).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      page: 2, limit: 20, search: "refund", view: "all", severity: "MEDIUM", category: "ALL", actor: "usr-2", dateRange: "all",
    });
  });
});
