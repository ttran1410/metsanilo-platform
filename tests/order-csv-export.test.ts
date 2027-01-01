import { beforeEach, describe, expect, it, vi } from "vitest";
import { csvTextCell } from "@/lib/csv-text-cell";

const { currentUser, hasUserPermission, getAdminOrdersForExport } = vi.hoisted(() => ({
  currentUser: vi.fn(),
  hasUserPermission: vi.fn(),
  getAdminOrdersForExport: vi.fn(),
}));

vi.mock("@/db/client", () => ({ db: vi.fn(() => ({ select: () => ({ from: () => ({ where: async () => [{ timezone: "Europe/Helsinki" }] }) }) })) }));
vi.mock("@/lib/env", () => ({ env: () => ({ SHOP_ID: "shop-test" }) }));
vi.mock("@/domain/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/domain/access")>()),
  currentUser,
  hasUserPermission,
}));
vi.mock("@/domain/admin-order-actions", () => ({ getAdminOrdersForExport }));

import { GET as exportOrders } from "@/app/api/admin/orders/export/route";

describe("order CSV text cells", () => {
  it.each(["=1+1", "+SUM(1,2)", "-1+2", "@SUM(1,2)", "  =1+1", "\t=1+1", "\uFEFF=1+1"])(
    "keeps formula-like value %j as text",
    (value) => expect(csvTextCell(value)).toBe(`"'${value}"`),
  );

  it("escapes CSV syntax after formula protection", () => {
    expect(csvTextCell('=HYPERLINK("url","label")\nnext')).toBe('"\'=HYPERLINK(""url"",""label"")\nnext"');
    expect(csvTextCell('Normal, "name"')).toBe('"Normal, ""name"""');
    expect(csvTextCell("+358401234567")).toBe('"\'+358401234567"');
  });
});

describe("orders CSV export", () => {
  beforeEach(() => {
    currentUser.mockResolvedValue({ id: "usr-1", role: "ADMIN", shopId: "shop-test", email: "admin@example.test" });
    hasUserPermission.mockResolvedValue(true);
  });

  function exportedOrder(overrides: Record<string, unknown>) {
    return {
      publicReference: "MN-1", createdAt: "2026-07-01T10:00:00.000Z", customerName: "Test Customer", mobile: null, email: null,
      fulfillmentMethod: "PICKUP", fulfillmentDate: "2026-07-05", pickupTime: "10:00", streetAddress: null, city: null,
      productNameFi: "Mustikka", packageLabelFi: "10 l", volumeMl: 10000, status: "CONFIRMED", paymentStatus: "UNPAID", finalTotalCents: 5000, itemSubtotalCents: 5000, cameIn: "Website",
      ...overrides,
    };
  }

  it("leaves City empty when no city was recorded and keeps a recorded city (#527)", async () => {
    getAdminOrdersForExport.mockResolvedValue([
      exportedOrder({ publicReference: "MN-PICKUP" }),
      exportedOrder({ publicReference: "MN-DELIVERY", fulfillmentMethod: "DELIVERY", pickupTime: null, streetAddress: "Kauppatie 1", city: "Ulvila" }),
    ]);

    const response = await exportOrders(new Request("http://localhost/api/admin/orders/export"));
    expect(response.status).toBe(200);
    const [header, pickup, delivery] = (await response.text()).split("\n").map((line) => line.split(","));
    const cityIndex = header.indexOf("City");

    expect(pickup[0]).toBe('"MN-PICKUP"');
    expect(pickup[cityIndex]).toBe('""');
    expect(delivery[0]).toBe('"MN-DELIVERY"');
    expect(delivery[cityIndex]).toBe('"Ulvila"');
  });

  it.each(["", "?ids=a,b"])("writes every millilitre of the volume, in litres with a decimal point%s (#773)", async (query) => {
    const volumes = [1, 250, 999, 1250, 10000, 20000];
    getAdminOrdersForExport.mockResolvedValue(volumes.map((volumeMl) => exportedOrder({ volumeMl })));
    const [header, ...rows] = (await (await exportOrders(new Request(`http://localhost/api/admin/orders/export${query}`))).text()).split("\n").map((line) => line.split(","));
    expect(rows.map((row) => row[header.indexOf("Volume (L)")])).toEqual(["0.001", "0.25", "0.999", "1.25", "10", "20"]);
    expect(rows.map((row) => row[header.indexOf("Total Amount (€)")])).toEqual(volumes.map(() => "50.00"));
  });

  it("names the berry and how the order came in last, as text (#919, #1210)", async () => {
    getAdminOrdersForExport.mockResolvedValue([exportedOrder({ productNameFi: "=Mustikka", cameIn: "=Fair" })]);
    const [header, row] = (await (await exportOrders(new Request("http://localhost/api/admin/orders/export"))).text()).split("\n").map((line) => line.split(","));
    expect(header.slice(-2)).toEqual(["Berry", "Came In By"]);
    expect(row).toHaveLength(header.length);
    expect(row.slice(-2)).toEqual(['"\'=Mustikka"', '"\'=Fair"']);
  });
});
