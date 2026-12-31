import { exportBerryPurchases } from "@/domain/berry-purchases";
import { failure } from "@/app/api/response";
import { executeAdmin, parseJson } from "../../module";
import { parseWith, purchaseListCommand } from "../schema";

export const runtime = "nodejs";

/** The accountant's list. A POST, because every download is written in the audit log (#1191). */
export async function POST(request: Request) {
  try {
    const { csv, fileName } = await executeAdmin(request, {
      permission: "picking.pay",
      parse: async (incoming) => parseWith(purchaseListCommand, await parseJson<unknown>(incoming)),
      run: async (input, { database, context: { actor, shop } }) => exportBerryPurchases(database, { actor, shop: { id: shop.shopId } }, input),
    });
    return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${fileName}"`, "cache-control": "no-store" } });
  } catch (error) {
    return failure(error, request);
  }
}
