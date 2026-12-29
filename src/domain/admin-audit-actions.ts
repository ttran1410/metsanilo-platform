import type { Database } from "@/db/client";
import { hasUserPermission } from "./access";
import { exportAuditEntries, getAuditMetrics, listAuditEntries, type AuditAccess, type AuditFilters } from "./audit";
import type { AuditListQuery } from "./audit-query";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";

export type AdminAuditQuery = AuditListQuery;

async function auditAccess(database: Database, context: AdminActionContext): Promise<AuditAccess> {
  const [customers, orders] = await Promise.all([hasUserPermission(database, context.actor, "customers.read"), hasUserPermission(database, context.actor, "orders.read")]);
  return { customers, orders };
}

export async function exportAdminAuditEntries(database: Database, context: AdminActionContext, filters: AuditFilters) {
  assertAdminActionContext(context);
  return exportAuditEntries(database, await auditAccess(database, context), filters);
}

export async function getAdminAuditData(database: Database, context: AdminActionContext, query: AdminAuditQuery) {
  assertAdminActionContext(context);
  const [entries, metrics] = await Promise.all([listAuditEntries(database, await auditAccess(database, context), query), getAuditMetrics(database)]);
  return { ...entries, metrics };
}
