import { z } from "zod";
import { setUserAccess } from "@/domain/admin-user-actions";
import { DomainError } from "@/domain/errors";
import { PERMISSIONS } from "@/lib/permissions";
import { assertAdminPermission, executeAdminRoute, parseJson } from "../../../module";

export const runtime = "nodejs";

const role = z.enum(["ADMIN", "MANAGER", "STAFF", "CONTENT_CREATOR"]);
const command = z.object({
  role,
  permissions: z.array(z.enum(PERMISSIONS)),
  // Free text: a name this release does not know is a stale page, not wrong input.
  expected: z.object({ role, permissions: z.array(z.string()) }),
  permissionReview: z.object({
    fromRole: role,
    rows: z.array(z.object({ id: z.string(), permission: z.string(), granted: z.boolean(), updatedAt: z.string() })),
  }).optional(),
});

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "shop_permissions.assign",
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw new DomainError("VALIDATION_ERROR", "Invalid role or permissions", 422);
      return { userId: (await params).id, ...parsed.data };
    },
    // `expected.role` is checked against the stored role before anything is saved.
    authorize: async (input, { context }) => {
      if (input.role !== input.expected.role) await assertAdminPermission(context, "shop_users.manage");
    },
    run: (input, { database, context: { actor, shop } }) =>
      setUserAccess(database, { actor, shop: { id: shop.shopId } }, input),
  });
}
