import { z } from "zod";
import { PICKER_TIMES, PICKER_VIEWS } from "@/domain/picker-values";
import { createPicker, listPickers } from "@/domain/pickers";
import { parseAdminListQuery } from "@/lib/admin-list-query";
import { executeAdminRoute, parseJson } from "../module";
import { createPickerCommand, parseWith } from "./schema";

export const runtime = "nodejs";

const filterSchema = z.object({
  view: z.enum(PICKER_VIEWS).optional(),
  canCome: z.enum(PICKER_TIMES).optional(),
  car: z.enum(["yes", "no"]).optional(),
});

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "pickers.read",
    parse: async () => ({ query: parseAdminListQuery(request), filters: parseWith(filterSchema, Object.fromEntries(new URL(request.url).searchParams)) }),
    run: async ({ query, filters: { car, ...filters } }, { database, context: { actor, shop } }) =>
      listPickers(database, { actor, shop: { id: shop.shopId } }, query, { ...filters, ...(car && { hasCar: car === "yes" }) }),
  });
}

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "pickers.manage",
    status: 201,
    parse: async (incoming) => parseWith(createPickerCommand, await parseJson<unknown>(incoming)),
    run: async (input, { database, context: { actor, shop } }) => createPicker(database, { actor, shop: { id: shop.shopId } }, input),
  });
}
