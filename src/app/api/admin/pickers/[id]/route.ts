import { changePickerStatus, deletePicker, getPicker, savePickerNote, updatePicker } from "@/domain/pickers";
import { executeAdminRoute, parseJson } from "../../module";
import { changePickerSchema, expectedSchema, parseWith } from "../schema";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "pickers.read",
    parse: async () => (await params).id,
    run: async (id, { database, context: { actor, shop } }) => getPicker(database, { actor, shop: { id: shop.shopId } }, id),
  });
}

/** One change at a time: `update` the details, save the `note`, or change the `status`. */
export async function PATCH(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "pickers.manage",
    parse: async (incoming) => ({ id: (await params).id, change: parseWith(changePickerSchema, await parseJson<unknown>(incoming)) }),
    run: async ({ id, change }, { database, context: { actor, shop } }) => {
      const context = { actor, shop: { id: shop.shopId } };
      if (change.action === "note") return savePickerNote(database, context, id, change);
      if (change.action === "status") return changePickerStatus(database, context, id, change);
      return updatePicker(database, context, id, change);
    },
  });
}

/** Carries the version as ?expectedVersion=N and, to name who changed it since, ?expectedUpdatedAt=. */
export async function DELETE(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "pickers.manage",
    parse: async (incoming) => {
      const query = new URL(incoming.url).searchParams;
      return { id: (await params).id, expected: parseWith(expectedSchema, { expectedVersion: Number(query.get("expectedVersion") ?? Number.NaN), expectedUpdatedAt: query.get("expectedUpdatedAt") ?? undefined }) };
    },
    run: async ({ id, expected }, { database, context: { actor, shop } }) => deletePicker(database, { actor, shop: { id: shop.shopId } }, id, expected),
  });
}
