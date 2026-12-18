import { getAdminOrdersForExport } from "@/domain/admin-order-actions";
import { failure } from "../../../response";
import { executeAdmin } from "../../module";
import { csvTextCell } from "@/lib/csv-text-cell";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const ordersList = await executeAdmin(request, {
      permission: "orders.export",
      parse: async () => new URL(request.url).searchParams,
      run: async (searchParams, { database, context }) => {
        const idsParam = searchParams.get("ids");
        const selectedIds = idsParam ? idsParam.split(",").filter(Boolean) : [];
        return getAdminOrdersForExport(database, { actor: context.actor, shop: { id: context.shop.shopId } }, selectedIds);
      },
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
    ];

    const csvRows = [headers.join(",")];

    for (const o of ordersList) {
      const row = [
        csvTextCell(o.publicReference),
        csvTextCell(o.createdAt.slice(0, 10)),
        csvTextCell(o.customerName || ""),
        csvTextCell(o.mobile ?? ""),
        csvTextCell(o.email ?? ""),
        csvTextCell(o.fulfillmentMethod),
        csvTextCell(o.fulfillmentDate),
        csvTextCell(o.pickupTime ?? ""),
        csvTextCell(o.streetAddress || ""),
        csvTextCell(o.city || "Pori"),
        csvTextCell(o.packageLabelFi || ""),
        (o.volumeMl / 1000).toFixed(1),
        csvTextCell(o.status),
        csvTextCell(o.paymentStatus ?? "UNPAID"),
        ((o.finalTotalCents ?? o.itemSubtotalCents) / 100).toFixed(2),
      ];
      csvRows.push(row.join(","));
    }

    const csvContent = csvRows.join("\n");

    return new Response(csvContent, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="metsanilo-orders-${new Date().toISOString().slice(0, 10)}.csv"`,
      },
    });
  } catch (error) {
    return failure(error, request);
  }
}
