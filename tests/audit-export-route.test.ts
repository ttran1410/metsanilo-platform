import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FormattedAuditItem } from "@/domain/audit";

const { currentUser, hasUserPermission, exportAuditEntries } = vi.hoisted(() => ({
  currentUser: vi.fn(),
  hasUserPermission: vi.fn(),
  exportAuditEntries: vi.fn(),
}));

vi.mock("@/db/client", () => ({ db: vi.fn(() => ({ select: () => ({ from: () => ({ where: async () => [{ timezone: "Europe/Helsinki" }] }) }) })) }));
vi.mock("@/lib/env", () => ({ env: () => ({ SHOP_ID: "shop-test" }) }));
vi.mock("@/domain/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/domain/access")>()),
  currentUser,
  hasUserPermission,
}));
vi.mock("@/domain/audit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/domain/audit")>()),
  exportAuditEntries,
}));

import { GET as exportAudit } from "@/app/api/admin/audit/export/route";

/** Minimal RFC 4180 reader, independent of the serializer under test. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(cell); cell = ""; }
    else if (char === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += char;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

function auditItem(overrides: Partial<FormattedAuditItem>): FormattedAuditItem {
  return {
    id: "aud-1", actor: "usr-1", actorInfo: { name: "x", type: "STAFF" }, action: "order.updated", actionTitle: "",
    entityType: "order", entityId: "ord-1", targetInfo: { label: "" }, detailsJson: "{}", createdAt: "2026-12-01T10:00:00.000Z",
    severity: "STANDARD", category: "ORDERS", diff: { summary: "Order updated" }, ...overrides,
  };
}

function exportBatches(...batches: FormattedAuditItem[][]) {
  exportAuditEntries.mockImplementation(async function* () {
    yield* batches;
  });
}

describe("audit CSV export", () => {
  beforeEach(() => {
    currentUser.mockResolvedValue({ id: "usr-1", role: "ADMIN", shopId: "shop-test", email: "admin@example.test" });
    hasUserPermission.mockResolvedValue(true);
  });

  it("round-trips every column as one cell and neutralizes formula prefixes", async () => {
    const details = JSON.stringify({ summary: 'Line one\nline "two", three', reason: "Ääkköset ✓" });
    exportBatches([auditItem({
        actorDisplayName: 'Aino "The Boss", Korhonen',
        actorEmail: "aino@example.test",
        action: 'odd"action,name',
        entityType: "order\nline",
        entityId: "=HYPERLINK(\"http://x\")",
        correlationId: "@corr",
        createdAt: '2026-12-01T10:00:00.000Z"',
        diff: { summary: 'Line one\nline "two", three', reason: "Ääkköset ✓" },
        detailsJson: details,
      })]);

    const response = await exportAudit(new Request("http://localhost/api/admin/audit/export?format=csv"));
    expect(response.status).toBe(200);
    const [header, row, ...rest] = parseCsv(await response.text());

    expect(rest).toEqual([]);
    expect(header).toHaveLength(11);
    expect(row).toEqual([
      '2026-12-01T10:00:00.000Z"',
      'Aino "The Boss", Korhonen',
      "aino@example.test",
      "STANDARD",
      "ORDERS",
      'odd"action,name',
      "order\nline",
      "'=HYPERLINK(\"http://x\")",
      "'@corr",
      'Line one\nline "two", three - Ääkköset ✓',
      details,
    ]);
  });

  it("streams every batch into one CSV with a single header", async () => {
    exportBatches([auditItem({ id: "a", entityId: "ord-a" }), auditItem({ id: "b", entityId: "ord-b" })], [auditItem({ id: "c", entityId: "ord-c" })]);
    const response = await exportAudit(new Request("http://localhost/api/admin/audit/export?format=csv&q=refund"));

    const rows = parseCsv(await response.text());
    expect(rows.map((row) => row[7])).toEqual(["Entity ID", "ord-a", "ord-b", "ord-c"]);
    expect(exportAuditEntries).toHaveBeenCalledWith(expect.anything(), { customers: true, orders: true, pickers: true, waitingList: true, inbox: true, purchases: true }, { search: "refund", view: "all", category: "ALL", actor: "ALL", dateRange: "all" });
  });

  it("streams every batch into one JSON array", async () => {
    exportBatches([auditItem({ id: "a" }), auditItem({ id: "b" })], [auditItem({ id: "c" })]);
    const response = await exportAudit(new Request("http://localhost/api/admin/audit/export?format=json"));

    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("content-disposition")).toMatch(/\.json"$/);
    const body = await response.text();
    expect(body).toBe(JSON.stringify([auditItem({ id: "a" }), auditItem({ id: "b" }), auditItem({ id: "c" })], null, 2));
  });

  it("returns an empty JSON array and a header-only CSV when nothing matches", async () => {
    exportBatches();
    expect(await (await exportAudit(new Request("http://localhost/api/admin/audit/export?format=json"))).json()).toEqual([]);
    exportBatches();
    expect(parseCsv(await (await exportAudit(new Request("http://localhost/api/admin/audit/export?format=csv"))).text())).toHaveLength(1);
  });

  it("returns the JSON error envelope when the first batch fails", async () => {
    exportAuditEntries.mockImplementation(async function* () {
      throw new Error("database unavailable");
    });
    const response = await exportAudit(new Request("http://localhost/api/admin/audit/export?format=csv"));

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ correlationId: expect.any(String) });
  });
});
