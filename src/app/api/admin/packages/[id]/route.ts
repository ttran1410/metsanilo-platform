import { z } from "zod";
import { deleteAdminPackage, setAdminDefaultPackage, updateAdminPackage } from "@/domain/admin-products-actions";
import { fromZodError } from "@/domain/errors";
import { executeAdminRoute, parseJson, type AdminExecutionContext } from "../../module";

export const runtime = "nodejs";
// A field left out keeps its value. `expected` holds the values the form loaded for the fields it changes.
const update = z.object({ labelFi: z.string(), labelEn: z.string(), volumeMl: z.number().int(), priceCents: z.number().int(), active: z.boolean() }).partial();
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("update"), package: update, expected: update.optional() }),
  z.object({ action: z.literal("default") }),
]);
const actionContext = (context: AdminExecutionContext) => ({ actor: context.actor, shop: { id: context.shop.shopId } });

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "catalog.package.write",
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid package command");
      return parsed.data;
    },
    run: async (input, { database, context }) => {
      const id = (await params).id;
      const action = actionContext(context);
      return input.action === "default" ? setAdminDefaultPackage(database, action, id) : updateAdminPackage(database, action, id, input.package, input.expected);
    },
  });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "catalog.package.write",
    parse: async () => (await params).id,
    run: async (id, { database, context }) => deleteAdminPackage(database, actionContext(context), id),
  });
}

