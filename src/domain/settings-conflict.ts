import { and, desc, eq, gt, or } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, users } from "@/db/schema";
import { DomainError } from "./errors";

/** The `detail` of a settings `409 STALE_VERSION`: what another save changed, by whom (display name) and when. */
export type SettingsConflict = { changedFields: string[]; updatedBy: string | null; updatedAt: string | null };

type AuditDetails = { before?: Record<string, unknown>; after?: Record<string, unknown>; clearedDefaultIds?: string[] };

/**
 * Builds the conflict from the audit entries of the record. Pass `changedFields` when the caller knows which fields
 * differ; otherwise they are every field changed after `since`, the `updatedAt` the client loaded. `apiNames` renames
 * columns that the API calls something else.
 */
export async function settingsConflict(
  database: Pick<Database, "select" | "query">,
  input: { shopId: string; entityType: string; entityId: string; message: string; changedFields?: string[]; since?: string; apiNames?: Record<string, string> },
) {
  const rows = await database
    .select({ actor: auditEntries.actor, entityId: auditEntries.entityId, detailsJson: auditEntries.detailsJson, createdAt: auditEntries.createdAt })
    .from(auditEntries)
    .where(and(eq(auditEntries.shopId, input.shopId), eq(auditEntries.entityType, input.entityType), input.since && input.since !== "default" ? gt(auditEntries.createdAt, input.since) : undefined))
    .orderBy(desc(auditEntries.createdAt))
    .limit(100);
  const changes = rows.flatMap((row) => {
    const details = JSON.parse(row.detailsJson) as AuditDetails;
    // Making one place the default clears the flag of another, which the audit records on the new default only.
    if (row.entityId !== input.entityId) return details.clearedDefaultIds?.includes(input.entityId) ? [{ ...row, fields: ["isDefault"] }] : [];
    return details.before && details.after ? [{ ...row, fields: Object.keys(details.after) }] : [];
  });
  const changedFields = input.changedFields ?? [...new Set(changes.flatMap((change) => change.fields))];
  const latest = changes.find((change) => change.fields.some((field) => changedFields.includes(field)));
  const person = latest && (await database.query.users.findFirst({ where: and(eq(users.shopId, input.shopId), or(eq(users.email, latest.actor), eq(users.id, latest.actor))) }));
  const detail: SettingsConflict = { changedFields: [...new Set(changedFields.map((field) => input.apiNames?.[field] ?? field))], updatedBy: person?.displayName ?? null, updatedAt: latest?.createdAt ?? null };
  return new DomainError("STALE_VERSION", input.message, 409, undefined, detail);
}
