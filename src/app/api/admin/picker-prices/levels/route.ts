import { getPickerLevels, savePickerLevels } from "@/domain/picker-prices";
import { executeAdminRoute, parseJson } from "../../module";
import { parseWith, savePickerLevelsCommand } from "../schema";

export const runtime = "nodejs";

/** What the two quality levels mean, in Finnish and English. */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "pickers.read",
    parse: async () => undefined,
    run: async (_input, { database, context: { actor, shop } }) => getPickerLevels(database, { actor, shop: { id: shop.shopId } }),
  });
}

export async function PUT(request: Request) {
  return executeAdminRoute(request, {
    permission: "pickers.manage",
    parse: async (incoming) => parseWith(savePickerLevelsCommand, await parseJson<unknown>(incoming)),
    run: async ({ expected, ...input }, { database, context: { actor, shop } }) => savePickerLevels(database, { actor, shop: { id: shop.shopId } }, input, expected),
  });
}
