import { changePickerStatus, deletePicker, getPicker, savePickerNote, settlePickerAnswers, updatePicker } from "@/domain/pickers";
import { executeAdminRoute, parseJson } from "../../module";
import { loadedFromQuery } from "../../seasons/schema";
import { changePickerSchema, parseWith } from "../schema";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "pickers.read",
    parse: async () => (await params).id,
    run: async (id, { database, context: { actor, shop } }) => getPicker(database, { actor, shop: { id: shop.shopId } }, id),
  });
}

/** One change at a time: `update` the details, save the `note`, change the `status`, or use or keep the new `answers`. */
export async function PATCH(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "pickers.manage",
    parse: async (incoming) => ({ id: (await params).id, change: parseWith(changePickerSchema, await parseJson<unknown>(incoming)) }),
    run: async ({ id, change }, { database, context: { actor, shop } }) => {
      const context = { actor, shop: { id: shop.shopId } };
      if (change.action === "note") return savePickerNote(database, context, id, change);
      if (change.action === "status") return changePickerStatus(database, context, id, change);
      if (change.action === "answers") return settlePickerAnswers(database, context, id, change);
      return updatePicker(database, context, id, change);
    },
  });
}

export async function DELETE(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "pickers.manage",
    parse: async (incoming) => ({ id: (await params).id, expected: loadedFromQuery(incoming) }),
    run: async ({ id, expected }, { database, context: { actor, shop } }) => deletePicker(database, { actor, shop: { id: shop.shopId } }, id, expected),
  });
}
