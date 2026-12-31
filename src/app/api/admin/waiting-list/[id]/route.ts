import { hasUserPermission } from "@/domain/access";
import { changeWaitingLink } from "@/domain/inbox/waiting-link";
import { changeWaitingPlace, deleteWaitingPlace, getWaitingPlace } from "@/domain/waiting-list";
import { assertAdminPermission, executeAdminRoute, parseJson } from "../../module";
import { changeCommand, deleteCommand, isLinkAction, linkCommand, parseWith, shownPlaces } from "../schema";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "waiting_list.read",
    parse: async () => (await params).id,
    run: async (id, { database, context }) => {
      const { actor, shop } = context;
      const canReadCustomers = await hasUserPermission(database, actor, "customers.read");
      return (await shownPlaces(database, context, [await getWaitingPlace(database, { actor, shop: { id: shop.shopId } }, id, canReadCustomers)], canReadCustomers))[0];
    },
  });
}

/**
 * One step at a time: asked, no answer, keep waiting, archive or put back. Or whether a conversation is the same person's
 * (#1207), for the waiting list and the inbox: that also needs `inbox.reply`, and an answer about the same number `customers.read`.
 */
export async function PATCH(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "waiting_list.write",
    parse: async (incoming) => {
      const body = await parseJson<unknown>(incoming);
      const { id } = await params;
      return isLinkAction(body) ? { id, link: parseWith(linkCommand, body) } : { id, change: parseWith(changeCommand, body) };
    },
    authorize: async ({ link }, { context }) => {
      if (!link) return;
      await assertAdminPermission(context, "inbox.reply");
      if (link.action === "LINK" || link.action === "REFUSE_LINK") await assertAdminPermission(context, "customers.read");
    },
    run: async ({ id, link, change }, { database, context: { actor, shop } }) => {
      const context = { actor, shop: { id: shop.shopId } };
      if (!link) return changeWaitingPlace(database, context, id, change);
      await changeWaitingLink(database, context, id, link);
      return getWaitingPlace(database, context, id);
    },
  });
}

/** "Delete now", only for a place in the Archive, with a reason for the audit log. */
export async function DELETE(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "waiting_list.write",
    parse: async (incoming) => ({ id: (await params).id, input: parseWith(deleteCommand, await parseJson<unknown>(incoming)) }),
    run: async ({ id, input }, { database, context: { actor, shop } }) => deleteWaitingPlace(database, { actor, shop: { id: shop.shopId } }, id, input),
  });
}
