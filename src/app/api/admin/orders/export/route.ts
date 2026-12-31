import { getAdminOrdersForExport } from "@/domain/admin-order-actions";
import { shopTimezone } from "@/domain/shop-time";
import { failure } from "../../../response";
import { executeAdmin } from "../../module";
import { adminQueryParam, parseAdminListQuery } from "@/lib/admin-list-query";
import { parseAdminOrdersFilters, parseAdminOrdersSort } from "@/lib/admin-orders-query";
import { csvTextCell } from "@/lib/csv-text-cell";
import { dateKeyInTimezone, todayInTimezone } from "@/lib/format";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const { ordersList, timezone } = await executeAdmin(request, {
      permission: "orders.export",
      parse: async () => ({
        selectedIds: adminQueryParam(request, "ids")?.split(",").filter(Boolean) ?? [],
        q: parseAdminListQuery(request).q,
        sort: parseAdminOrdersSort(request),
        filters: parseAdminOrdersFilters(request),
      }),
      run: async (query, { database, context }) => ({
        ordersList: await getAdminOrdersForExport(database, { actor: context.actor, shop: { id: context.shop.shopId } }, query),
        timezone: await shopTimezone(database, context.shop.shopId),
      }),
    });

    const headers = [
      "Public Reference",
      "Created At",
      "Customer Name",
      "Mobile",
      "Email",
      "Fulfillment Method",
      "Fulfillment Date",
      "Pickup Time",
      "Street Address",
      "City",
      "Package",
      "Volume (L)",
      "Status",
      "Payment Status",
      "Total Amount (€)",
      // Last, so that the columns people already use keep their place.
      "Berry",
      "Came In By",
    ];

    const csvRows = [headers.join(",")];

    for (const o of ordersList) {
      const row = [
        csvTextCell(o.publicReference),
        csvTextCell(dateKeyInTimezone(timezone, o.createdAt)),
        csvTextCell(o.customerName || ""),
        csvTextCell(o.mobile ?? ""),
        csvTextCell(o.email ?? ""),
        csvTextCell(o.fulfillmentMethod),
        csvTextCell(o.fulfillmentDate),
        csvTextCell(o.pickupTime ?? ""),
        csvTextCell(o.streetAddress || ""),
        csvTextCell(o.city ?? ""),
        csvTextCell(o.packageLabelFi || ""),
        (o.volumeMl / 1000).toFixed(1),
        csvTextCell(o.status),
        csvTextCell(o.paymentStatus ?? "UNPAID"),
        ((o.finalTotalCents ?? o.itemSubtotalCents) / 100).toFixed(2),
        csvTextCell(o.productNameFi || ""),
        csvTextCell(o.cameIn),
      ];
      csvRows.push(row.join(","));
    }

    const csvContent = csvRows.join("\n");

    return new Response(csvContent, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="metsanilo-orders-${todayInTimezone(timezone)}.csv"`,
      },
    });
  } catch (error) {
    return failure(error, request);
  }
}
