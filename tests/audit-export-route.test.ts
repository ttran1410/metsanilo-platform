import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FormattedAuditItem } from "@/domain/audit";

const { currentUser, hasUserPermission, listAuditEntries } = vi.hoisted(() => ({
  currentUser: vi.fn(),
  hasUserPermission: vi.fn(),
  listAuditEntries: vi.fn(),
}));

vi.mock("@/db/client", () => ({ db: vi.fn(() => ({})) }));
vi.mock("@/lib/env", () => ({ env: () => ({ SHOP_ID: "shop-test" }) }));
vi.mock("@/domain/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/domain/access")>()),
  currentUser,
  hasUserPermission,
}));
vi.mock("@/domain/audit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/domain/audit")>()),
  listAuditEntries,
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
    id: "aud-1", actor: "usr-1", actorInfo: { name: "x", type: "STAFF" }, action: "order.updated", actionTitle: "", actionIcon: "",
    entityType: "order", entityId: "ord-1", targetInfo: { label: "" }, detailsJson: "{}", createdAt: "2026-12-01T10:00:00.000Z",
    severity: "STANDARD", category: "ORDERS", diff: { summary: "Order updated" }, ...overrides,
  };
}

describe("audit CSV export", () => {
  beforeEach(() => {
    currentUser.mockResolvedValue({ id: "usr-1", role: "ADMIN", shopId: "shop-test", email: "admin@example.test" });
    hasUserPermission.mockResolvedValue(true);
  });

  it("round-trips every column as one cell and neutralizes formula prefixes", async () => {
    const details = JSON.stringify({ summary: 'Line one\nline "two", three', reason: "Ääkköset ✓" });
    listAuditEntries.mockResolvedValue({
      items: [auditItem({
        actorDisplayName: 'Aino "The Boss", Korhonen',
        actorEmail: "aino@example.test",
        action: 'odd"action,name',
        entityType: "order\nline",
        entityId: "=HYPERLINK(\"http://x\")",
        correlationId: "@corr",
        createdAt: '2026-12-01T10:00:00.000Z"',
        diff: { summary: 'Line one\nline "two", three', reason: "Ääkköset ✓" },
        detailsJson: details,
      })],
      total: 1,
    });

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
});
