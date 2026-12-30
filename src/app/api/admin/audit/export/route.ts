import { NextResponse } from "next/server";
import { exportAdminAuditEntries } from "@/domain/admin-audit-actions";
import type { FormattedAuditItem } from "@/domain/audit";
import { shopToday } from "@/domain/shop-time";
import { executeAdmin } from "@/app/api/admin/module";
import { failure } from "@/app/api/response";
import { csvTextCell } from "@/lib/csv-text-cell";
import { parseAuditExportQuery } from "@/domain/audit-query";

export const dynamic = "force-dynamic";

const CSV_HEADERS = ["Timestamp", "Actor", "Role/Email", "Severity", "Category", "Action", "Entity Type", "Entity ID", "Correlation ID", "Summary / Reason", "Raw JSON"];

function csvRow(item: FormattedAuditItem) {
  return [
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
  ].map(csvTextCell).join(",");
}

async function* csvChunks(batches: AsyncIterable<FormattedAuditItem[]>) {
  yield CSV_HEADERS.map(csvTextCell).join(",");
  for await (const batch of batches) yield `\n${batch.map(csvRow).join("\n")}`;
}

/** Same layout as JSON.stringify(items, null, 2), written one batch at a time. */
async function* jsonChunks(batches: AsyncIterable<FormattedAuditItem[]>) {
  let first = true;
  yield "[";
  for await (const batch of batches) {
    yield batch.map((item, index) => `${first && index === 0 ? "\n" : ",\n"}  ${JSON.stringify(item, null, 2).replaceAll("\n", "\n  ")}`).join("");
    first = false;
  }
  yield first ? "]" : "\n]";
}

function textStream(chunks: AsyncGenerator<string>) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { value, done } = await chunks.next();
      if (done) controller.close();
      else controller.enqueue(encoder.encode(value));
    },
    async cancel() {
      await chunks.return(undefined);
    },
  });
}

export async function GET(request: Request) {
  try {
    return await executeAdmin(request, {
      permission: "audit.export",
      parse: async () => parseAuditExportQuery(new URL(request.url).searchParams),
      run: async ({ format, ...filters }, { database, context: { actor, shop } }) => {
        // Exports stream every matching entry in batches. The first batch is read before the
        // response starts, so a failing query still returns the standard JSON error.
        const today = await shopToday(database, shop.shopId);
        const entries = await exportAdminAuditEntries(database, { actor, shop: { id: shop.shopId } }, filters);
        const first = await entries.next();
        async function* batches() {
          if (first.done) return;
          yield first.value;
          yield* entries;
        }

        const json = format === "json";
        return new NextResponse(textStream(json ? jsonChunks(batches()) : csvChunks(batches())), {
          headers: {
            "content-type": json ? "application/json" : "text/csv; charset=utf-8",
            "content-disposition": `attachment; filename="security-audit-export-${today}.${format}"`,
          },
        });
      },
    });
  } catch (error) {
    return failure(error, request);
  }
}
