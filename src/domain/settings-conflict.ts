import { and, desc, eq, gt, like, or } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, users } from "@/db/schema";
import { DomainError } from "./errors";

/** The `detail` of a settings, product, season, harvest, customer or review `409 STALE_VERSION`: what another save changed, by whom (display name) and when. */
export type SettingsConflict = { changedFields: string[]; updatedBy: string | null; updatedAt: string | null };

type AuditDetails = { before?: Record<string, unknown>; after?: Record<string, unknown>; clearedDefaultIds?: string[]; changedFields?: unknown; filledContactFields?: string[]; addedSecondNames?: number };

/** The fields an audit entry of the record itself says it changed; undefined when it changed none that a save is checked against. */
function fieldsOf(action: string, details: AuditDetails) {
  // Mapping a harvest to a season records its version too.
  if (details.before && details.after) return Object.keys(details.after).filter((field) => field !== "version");
  if (Array.isArray(details.changedFields)) return details.changedFields.filter((field): field is string => typeof field === "string");
  switch (action) {
    case "season.status_changed": return ["status"];
    case "season.archived": case "harvest_season.archived": return ["archivedAt"];
    case "customer.marketing_consent_updated": return ["marketingConsent"];
    // Joining also puts the notes together, which its entry does not record.
    case "customer.merged": return [...(details.filledContactFields?.length ? ["contact"] : []), ...(details.addedSecondNames ? ["secondNames"] : [])];
    default: return undefined;
  }
}

/**
 * Builds the conflict from the audit entries of the record. Pass `changedFields` when the caller knows which fields
 * differ; otherwise they are every field changed after `since`, the `updatedAt` the client loaded. Without either, nobody
 * and nothing is named, because an older change could be blamed. `apiNames` renames columns that the API calls something else.
 */
export async function settingsConflict(
  database: Pick<Database, "select" | "query">,
  input: { shopId: string; entityType: string; entityId: string; message: string; changedFields?: string[]; since?: string; apiNames?: Record<string, string> },
) {
  const known = input.changedFields !== undefined || input.since !== undefined;
  const rows = !known ? [] : await database
    .select({ action: auditEntries.action, actor: auditEntries.actor, entityId: auditEntries.entityId, detailsJson: auditEntries.detailsJson, createdAt: auditEntries.createdAt })
    .from(auditEntries)
    .where(and(eq(auditEntries.shopId, input.shopId), eq(auditEntries.entityType, input.entityType),
      or(eq(auditEntries.entityId, input.entityId), like(auditEntries.detailsJson, `%${input.entityId}%`)), input.since && input.since !== "default" ? gt(auditEntries.createdAt, input.since) : undefined))
    .orderBy(desc(auditEntries.createdAt))
    .limit(100);
  const changes = rows.flatMap((row) => {
    const details = JSON.parse(row.detailsJson) as AuditDetails;
    // Making one place the default clears the flag of another, which the audit records on the new default only.
    if (row.entityId !== input.entityId) return details.clearedDefaultIds?.includes(input.entityId) ? [{ ...row, fields: ["isDefault"] }] : [];
    const fields = fieldsOf(row.action, details);
    return fields ? [{ ...row, fields }] : [];
  });
  const changedFields = input.changedFields ?? [...new Set(changes.flatMap((change) => change.fields))];
  const latest = changedFields.length ? changes.find((change) => change.fields.some((field) => changedFields.includes(field))) : changes[0];
  const person = latest && (await database.query.users.findFirst({ where: and(eq(users.shopId, input.shopId), or(eq(users.email, latest.actor), eq(users.id, latest.actor))) }));
  const detail: SettingsConflict = { changedFields: [...new Set(changedFields.map((field) => input.apiNames?.[field] ?? field))], updatedBy: person?.displayName ?? null, updatedAt: latest?.createdAt ?? null };
  return new DomainError("STALE_VERSION", input.message, 409, undefined, detail);
}
