import { NextResponse } from "next/server";
import { listAuditEntries } from "@/domain/audit";
import { executeAdmin } from "@/app/api/admin/module";
import { failure } from "@/app/api/response";
import { csvTextCell } from "@/lib/csv-text-cell";
import { parseAuditExportQuery } from "@/domain/audit-query";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
  const result = await executeAdmin(request, {
    permission: "audit.export",
    parse: async () => parseAuditExportQuery(new URL(request.url).searchParams),
    run: async ({ format, search, severity, category, actor, dateRange }, { database }) => {
  // Fetch all matching records without pagination for full export
  const result = await listAuditEntries(database, {
    page: 1,
    limit: 10000,
    search,
    severity,
    category,
    actor,
    dateRange,
  });

  const todayStr = new Date().toISOString().slice(0, 10);

  if (format === "json") {
    const jsonBody = JSON.stringify(result.items, null, 2);
    return new NextResponse(jsonBody, {
      headers: {
        "content-type": "application/json",
        "content-disposition": `attachment; filename="security-audit-export-${todayStr}.json"`,
      },
    });
  }

  // Generate CSV
  const headers = ["Timestamp", "Actor", "Role/Email", "Severity", "Category", "Action", "Entity Type", "Entity ID", "Correlation ID", "Summary / Reason", "Raw JSON"];
  const rows = result.items.map((item) =>
    [
      item.createdAt,
      item.actorDisplayName ?? item.actor,
      item.actorEmail ?? "",
      item.severity,
      item.category,
      item.action,
      item.entityType,
      item.entityId,
      item.correlationId ?? "",
      String(item.diff.summary) + (item.diff.reason ? ` - ${String(item.diff.reason)}` : ""),
      item.detailsJson,
    ].map(csvTextCell).join(",")
  );

  const csvContent = [headers.map(csvTextCell).join(","), ...rows].join("\n");

  return new NextResponse(csvContent, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="security-audit-export-${todayStr}.csv"`,
    },
  });
    },
  });
  return result;
  } catch (error) { return failure(error, request); }
}
