import { executeAdminRoute } from "../module";
import { getAdminAuditData } from "@/domain/admin-audit-actions";
import { parseAuditListQuery } from "@/domain/audit-query";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "audit.read",
    parse: async () => parseAuditListQuery(new URL(request.url).searchParams),
    run: async (query, { database, context }) =>
      getAdminAuditData(database, { actor: context.actor, shop: { id: context.shop.shopId } }, query),
  });
}
