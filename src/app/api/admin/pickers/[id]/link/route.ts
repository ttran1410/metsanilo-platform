import { getOrMakePickerLink } from "@/domain/picker-links";
import { executeAdminRoute, parseJson } from "../../../module";
import { parseWith, pickerLinkCommand } from "../../schema";

export const runtime = "nodejs";

/**
 * The private link of somebody in the team, made when there is none, or a new one that stops the old one (#1190).
 * `pickers.manage`, because whoever has the link opens the person's page.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "pickers.manage",
    parse: async (incoming) => ({ id: (await params).id, input: parseWith(pickerLinkCommand, await parseJson<unknown>(incoming)) }),
    run: async ({ id, input }, { database, context: { actor, shop } }) => getOrMakePickerLink(database, { actor, shop: { id: shop.shopId } }, id, input),
  });
}
