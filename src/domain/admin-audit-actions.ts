import type { Database } from "@/db/client";
import { getAuditMetrics, listAuditEntries } from "./audit";
import type { AuditListQuery } from "./audit-query";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";

export type AdminAuditQuery = AuditListQuery;

export async function getAdminAuditData(database: Database, context: AdminActionContext, query: AdminAuditQuery) {
  assertAdminActionContext(context);
  const [entries, metrics] = await Promise.all([listAuditEntries(database, query), getAuditMetrics(database)]);
  return { ...entries, metrics };
}
