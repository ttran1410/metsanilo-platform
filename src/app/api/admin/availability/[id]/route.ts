import { z } from "zod";
import { updateAdminAvailability } from "@/domain/admin-availability-actions";
import { assertAdminPermission, executeAdminRoute, parseJson } from "../../module";
import { DomainError } from "@/domain/errors";

export const runtime = "nodejs";

const expectedVersion = z.number().int().positive();
const command = z.discriminatedUnion("operation", [
  z.strictObject({
    operation: z.literal("CAPACITY"),
    expectedVersion,
    capacityMl: z.number().int().nonnegative(),
    source: z.enum(["MANUAL_EDIT", "QUICK_ADJUST"]).optional(),
  }),
  z.strictObject({
    operation: z.literal("SOLD_OUT"),
    expectedVersion,
    manualSoldOut: z.boolean(),
    soldOutReason: z.string().max(500).optional(),
  }),
  z.strictObject({
    operation: z.literal("CUTOFF"),
    expectedVersion,
    cutoffOverride: z.enum(["OPEN", "CLOSED"]).nullable(),
  }),
]);

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permissions: ["availability.write", "availability.sold_out", "availability.cutoff.override"],
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw new DomainError("VALIDATION_ERROR", "Invalid availability command", 422);
      return parsed.data;
    },
    authorize: async (input, { context }) => {
      const permission = input.operation === "CUTOFF"
        ? "availability.cutoff.override"
        : input.operation === "SOLD_OUT"
          ? "availability.sold_out"
          : "availability.write";
      await assertAdminPermission(context, permission);
    },
    run: async (input, { database, context }) => {
      const { id } = await params;
      return updateAdminAvailability(database, { actor: context.actor, shop: { id: context.shop.shopId } }, id, input);
    },
  });
}
