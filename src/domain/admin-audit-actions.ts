import type { Database } from "@/db/client";
import { hasUserPermission } from "./access";
import { exportAuditEntries, listAuditEntries, type AuditAccess, type AuditFilters } from "./audit";
import type { AuditListQuery } from "./audit-query";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";

export type AdminAuditQuery = AuditListQuery;

async function auditAccess(database: Database, context: AdminActionContext): Promise<AuditAccess> {
  const [customers, orders, pickers] = await Promise.all([hasUserPermission(database, context.actor, "customers.read"), hasUserPermission(database, context.actor, "orders.read"), hasUserPermission(database, context.actor, "pickers.read")]);
  return { customers, orders, pickers };
}

export async function exportAdminAuditEntries(database: Database, context: AdminActionContext, filters: AuditFilters) {
  assertAdminActionContext(context);
  return exportAuditEntries(database, await auditAccess(database, context), filters);
}

export async function getAdminAuditData(database: Database, context: AdminActionContext, query: AdminAuditQuery) {
  assertAdminActionContext(context);
  return listAuditEntries(database, await auditAccess(database, context), query);
}
