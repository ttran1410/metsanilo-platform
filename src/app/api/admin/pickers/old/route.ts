import { deleteOldPickers, listOldPickers } from "@/domain/pickers";
import { executeAdminRoute, parseJson } from "../../module";
import { deleteOldPickersCommand, parseWith } from "../schema";

export const runtime = "nodejs";

/** The pickers the privacy notice says must be deleted by now (#1187). Only for `pickers.manage`, because it leads to deleting. */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "pickers.manage",
    parse: async () => undefined,
    run: async (_input, { database, context: { actor, shop } }) => listOldPickers(database, { actor, shop: { id: shop.shopId } }),
  });
}

/** Deletes the ones the person saw that are still too old. */
export async function DELETE(request: Request) {
  return executeAdminRoute(request, {
    permission: "pickers.manage",
    parse: async (incoming) => parseWith(deleteOldPickersCommand, await parseJson<unknown>(incoming)),
    run: async (input, { database, context: { actor, shop } }) => deleteOldPickers(database, { actor, shop: { id: shop.shopId } }, input),
  });
}
