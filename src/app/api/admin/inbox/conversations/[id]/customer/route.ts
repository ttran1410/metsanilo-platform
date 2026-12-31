import { answerWhoIsWriting } from "@/domain/inbox/contacts";
import { assertAdminPermission, executeAdminRoute, parseJson } from "../../../../module";
import { customerSchema, inboxContext, parseWith } from "../../../schema";

export const runtime = "nodejs";

/** Staff say who is writing, with the answers of website orders, or that it is somebody else, or undo that. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "inbox.reply",
    parse: async (incoming) => ({ id: (await params).id, input: parseWith(customerSchema, await parseJson<unknown>(incoming)) }),
    authorize: async ({ input: { answer } }, { context }) => {
      // The question shows saved customers, and sharing a number or a new owner changes one.
      await assertAdminPermission(context, "customers.read");
      if (answer.answer === "SHARED" || answer.answer === "NEW_OWNER") await assertAdminPermission(context, "customers.write");
    },
    run: async ({ id, input }, { database, context }) => {
      const { context: inbox, rights } = await inboxContext(database, context);
      return answerWhoIsWriting(database, inbox, id, { ...input, canWriteCustomers: rights.canWriteCustomers });
    },
  });
}
