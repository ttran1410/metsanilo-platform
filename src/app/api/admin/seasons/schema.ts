import { z } from "zod";
import { DomainError, fromZodError } from "@/domain/errors";

/** Request schemas shared by /api/admin/seasons and the product season adapters. */
export const seasonStatusSchema = z.enum(["UPCOMING", "ACTIVE", "PAUSED", "COMPLETED"]);
export const seasonDateSchema = z.iso.date();
const nameSchema = z.string().trim().min(2).max(120);
const notesSchema = z.string().max(2000).nullable();
const targetSchema = z.number().int().positive().nullable();
export const expectedVersionSchema = z.number().int().positive();

export const createSharedSeasonSchema = z.object({
  action: z.literal("create").optional(),
  nameFi: nameSchema,
  nameEn: nameSchema,
  startDate: seasonDateSchema,
  endDate: seasonDateSchema,
  status: seasonStatusSchema.optional(),
  notes: notesSchema.optional(),
});

export const cloneSharedSeasonSchema = z.object({
  action: z.literal("clone"),
  sourceSeasonId: z.string().min(1),
  nameFi: nameSchema,
  nameEn: nameSchema,
  startDate: seasonDateSchema,
  endDate: seasonDateSchema,
  notes: notesSchema.optional(),
});

export const sharedSeasonCommandSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update"),
    expectedVersion: expectedVersionSchema,
    nameFi: nameSchema.optional(),
    nameEn: nameSchema.optional(),
    startDate: seasonDateSchema.optional(),
    endDate: seasonDateSchema.optional(),
    notes: notesSchema.optional(),
    /** Harvests that move with the season (#710). */
    harvests: z.array(z.object({ assignmentId: z.string().min(1), startDate: seasonDateSchema, endDate: seasonDateSchema, expectedVersion: expectedVersionSchema })).max(100).optional(),
  }),
  z.object({ action: z.literal("status"), expectedVersion: expectedVersionSchema, status: seasonStatusSchema }),
  z.object({ action: z.literal("archive"), expectedVersion: expectedVersionSchema }),
]);

export const assignProductSchema = z.object({
  productId: z.string().min(1),
  startDate: seasonDateSchema,
  endDate: seasonDateSchema,
  status: seasonStatusSchema.optional(),
  targetVolumeMl: targetSchema.optional(),
  notes: notesSchema.optional(),
  nameFi: nameSchema.optional(),
  nameEn: nameSchema.optional(),
});

export const seasonMemberCommandSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update"),
    expectedVersion: expectedVersionSchema,
    nameFi: nameSchema.optional(),
    nameEn: nameSchema.optional(),
    startDate: seasonDateSchema.optional(),
    endDate: seasonDateSchema.optional(),
    status: seasonStatusSchema.optional(),
    targetVolumeMl: targetSchema.optional(),
    notes: notesSchema.optional(),
  }),
  z.object({ action: z.literal("archive"), expectedVersion: expectedVersionSchema }),
]);

export function parseWith<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw fromZodError(parsed.error, "Invalid season inputs");
  return parsed.data;
}

/** DELETE carries the expected version as ?expectedVersion=N. */
export function expectedVersionFromQuery(request: Request) {
  const raw = new URL(request.url).searchParams.get("expectedVersion");
  const version = raw === null ? Number.NaN : Number(raw);
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new DomainError("VALIDATION_ERROR", "expectedVersion is required", 422, { expectedVersion: "Required positive integer" });
  }
  return version;
}
