import { z } from "zod";
import { AVAILABILITY_PLAN_LIMITS } from "@/domain/availability-plan-limits";
import { DomainError, fromZodError } from "@/domain/errors";

/** Request schemas shared by /api/admin/seasons and the product season adapters. */
export const seasonStatusSchema = z.enum(["UPCOMING", "ACTIVE", "PAUSED", "COMPLETED"]);
export const seasonDateSchema = z.iso.date();
const nameSchema = z.string().trim().min(2).max(120);
const notesSchema = z.string().max(2000).nullable();
const targetSchema = z.number().int().positive().nullable();
export const expectedVersionSchema = z.number().int().positive();
/** The `updatedAt` the client loaded with that version. A conflict then names the person and the fields. */
const expectedUpdatedAt = z.string().optional();
/** Whether a pause has a long enough reason depends on the current status, so the domain checks it (#779). */
const pauseReasonSchema = z.string().optional();
const assignmentIdSchema = z.string().min(1);

const uniqueHarvests = (harvests: { assignmentId: string }[]) => new Set(harvests.map((harvest) => harvest.assignmentId)).size === harvests.length;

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
  copyProducts: z.boolean().optional(),
  copyTargets: z.boolean().optional(),
}).refine((input) => !(input.copyProducts === false && input.copyTargets), { path: ["copyTargets"], message: "Targets can be copied only together with the products" });

export const sharedSeasonCommandSchema = z.discriminatedUnion("action", [
  // Strict, because a harvest that moves with its season changes its dates only (#763).
  z.strictObject({
    action: z.literal("update"),
    expectedVersion: expectedVersionSchema, expectedUpdatedAt,
    nameFi: nameSchema.optional(),
    nameEn: nameSchema.optional(),
    startDate: seasonDateSchema.optional(),
    endDate: seasonDateSchema.optional(),
    notes: notesSchema.optional(),
    /** Harvests that move with the season (#710), each at most once. */
    harvests: z.array(z.strictObject({ assignmentId: assignmentIdSchema, startDate: seasonDateSchema, endDate: seasonDateSchema, expectedVersion: expectedVersionSchema, expectedUpdatedAt })).max(100)
      .refine(uniqueHarvests, "Each harvest can be listed only once").optional(),
  }),
  z.object({
    action: z.literal("status"),
    expectedVersion: expectedVersionSchema, expectedUpdatedAt,
    status: seasonStatusSchema,
    reason: pauseReasonSchema,
    /** Harvests to activate with the season (#821), each at most once. */
    harvests: z.array(z.strictObject({ assignmentId: assignmentIdSchema, expectedVersion: expectedVersionSchema, expectedUpdatedAt })).max(100).refine(uniqueHarvests, "Each harvest can be listed only once").optional(),
  }),
  z.object({ action: z.literal("archive"), expectedVersion: expectedVersionSchema, expectedUpdatedAt }),
]);

/** The same litres on each of `dates` (#1247, #1248). */
const harvestLitresSchema = z.strictObject({ capacityMl: z.number().int().positive(), dates: z.array(seasonDateSchema).min(1).max(AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan) });

const assignProductSchema = z.object({
  productId: z.string().min(1),
  startDate: seasonDateSchema,
  endDate: seasonDateSchema,
  status: seasonStatusSchema.optional(),
  targetVolumeMl: targetSchema.optional(),
  notes: notesSchema.optional(),
  nameFi: nameSchema.optional(),
  nameEn: nameSchema.optional(),
  /** The same litres on each of `dates`, planned together with the harvest (#1247). Also needs `availability.write`. */
  litres: harvestLitresSchema.optional(),
});

const uniqueProducts = (items: { productId: string }[]) => new Set(items.map((item) => item.productId)).size === items.length;

/** Products that join a season together, each at most once. */
export const assignProductsSchema = z.object({
  items: z.array(assignProductSchema).min(1).max(100).refine(uniqueProducts, "Each product can be listed only once"),
});

/**
 * A new season, and from the guided setup its berries with their litres, all saved upcoming (#830). The form makes `id`,
 * so the same request again returns the same season. `sourceSeasonId` is the season it copies.
 */
export const seasonSetupSchema = createSharedSeasonSchema.extend({
  id: z.uuid().optional(),
  sourceSeasonId: z.string().min(1).optional(),
  /** One save of 20 berries with 1 000 days of litres takes about 2 s at 5 ms a database call; 100 berries would pass Turso's 5 s (#842). */
  products: z.array(assignProductSchema.omit({ status: true }).strict()).max(AVAILABILITY_PLAN_LIMITS.maxPlans, `At most ${AVAILABILITY_PLAN_LIMITS.maxPlans} berries can be set up together`).refine(uniqueProducts, "Each product can be listed only once").optional(),
}).refine((input) => !input.products?.length || (input.status ?? "UPCOMING") === "UPCOMING", { path: ["status"], message: "A season with berries starts as upcoming" });

export const seasonMemberCommandSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update"),
    expectedVersion: expectedVersionSchema, expectedUpdatedAt,
    nameFi: nameSchema.optional(),
    nameEn: nameSchema.optional(),
    startDate: seasonDateSchema.optional(),
    endDate: seasonDateSchema.optional(),
    status: seasonStatusSchema.optional(),
    targetVolumeMl: targetSchema.optional(),
    notes: notesSchema.optional(),
    reason: pauseReasonSchema,
  }),
  z.object({ action: z.literal("archive"), expectedVersion: expectedVersionSchema, expectedUpdatedAt }),
]);

/** The same commands through a season's address, which names the product but not which of its harvests (#761). */
export const seasonMemberTargetCommandSchema = seasonMemberCommandSchema.and(z.object({ assignmentId: assignmentIdSchema }));

/** Sells a harvest again on new days, all with the same litres (#1248). Also needs `availability.write`. */
const sellAgainCommandSchema = z.strictObject({
  action: z.literal("sell_again"),
  assignmentId: assignmentIdSchema, expectedVersion: expectedVersionSchema, expectedUpdatedAt,
  ...harvestLitresSchema.shape,
});

/** A PATCH through a season's address: selling again, or one of the member commands. */
export const parseSeasonMemberPatch = (value: unknown) => (value as { action?: unknown } | null)?.action === "sell_again"
  ? parseWith(sellAgainCommandSchema, value)
  : parseWith(seasonMemberTargetCommandSchema, value);

export function parseWith<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw fromZodError(parsed.error, "Invalid season inputs");
  return parsed.data;
}

/** DELETE carries the expected version as ?expectedVersion=N. */
function expectedVersionFromQuery(request: Request) {
  const raw = new URL(request.url).searchParams.get("expectedVersion");
  const version = raw === null ? Number.NaN : Number(raw);
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new DomainError("VALIDATION_ERROR", "expectedVersion is required", 422, { expectedVersion: "Required positive integer" });
  }
  return version;
}

/** What a DELETE was sent for: ?expectedVersion=N and, to name who changed it since, ?expectedUpdatedAt=. */
export function loadedFromQuery(request: Request) {
  return { expectedVersion: expectedVersionFromQuery(request), expectedUpdatedAt: new URL(request.url).searchParams.get("expectedUpdatedAt") ?? undefined };
}

/** DELETE through a season's address also carries the harvest's ID as ?assignmentId=. */
export function assignmentIdFromQuery(request: Request) {
  return parseWith(z.object({ assignmentId: assignmentIdSchema }), Object.fromEntries(new URL(request.url).searchParams)).assignmentId;
}
