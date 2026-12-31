import { z } from "zod";
import type { Database } from "@/db/client";
import { listUserPermissions } from "@/domain/access";
import { fromZodError } from "@/domain/errors";
import { INBOX_VIEWS } from "@/domain/inbox/inbox-values";
import type { AdminExecutionContext } from "../module";

const id = z.string().trim().min(1).max(100);
const expected = z.object({ expectedVersion: z.number().int().positive() });

export const viewSchema = z.object({ view: z.enum(INBOX_VIEWS).default("needs_reply") });
export const updatesSchema = viewSchema.extend({ conversationId: id.optional(), since: z.string().max(64).optional() });
export const messagesQuerySchema = z.object({ before: id.optional(), limit: z.coerce.number().int().min(1).max(50).optional() });

export const replySchema = z.object({
  body: z.string().max(20_000), idempotencyKey: id, lastSeenMessageId: id, sendAnyway: z.boolean().optional(),
  /** "Send in the chat" for a place in line (#1207): it is marked as asked with the message, or neither is saved. */
  waitingEntry: z.object({ id, expectedVersion: z.number().int().positive(), otherDay: z.boolean().optional() }).optional(),
});
export const noteSchema = z.object({ kind: z.enum(["NOTE", "CALL"]), body: z.string().max(20_000).nullable().optional(), via: z.literal("TEXT").optional(), idempotencyKey: id })
  .refine(({ kind, via }) => !via || kind === "CALL", { path: ["via"], message: "ONLY_CALL" });

export const changeSchema = z.discriminatedUnion("action", [
  expected.extend({ action: z.literal("assign"), userId: id.nullable() }),
  expected.extend({ action: z.literal("snooze"), until: z.string().max(40) }),
  expected.extend({ action: z.literal("close") }),
  expected.extend({ action: z.literal("reopen") }),
]);

/** The newest message the person saw, or back to new. */
export const readSchema = z.union([z.object({ seen: id }).strict(), z.object({ unread: z.literal(true) }).strict()]);

/** The answers of website orders (#1177), and the inbox's own two. `expectedVersion` is the contact's. */
export const customerSchema = expected.extend({
  answer: z.discriminatedUnion("answer", [
    z.object({ answer: z.enum(["CUSTOMER", "SHARED", "NEW_OWNER"]), customerId: id, version: z.number().int().positive() }),
    z.object({ answer: z.literal("NEW_CUSTOMER"), customerIds: z.array(id).max(200) }),
    z.object({ answer: z.literal("NOT_THEM") }),
    z.object({ answer: z.literal("UNDO") }),
  ]),
});

/** An order by its ID, or by the number somebody typed. */
export const linkOrderSchema = z.union([z.object({ orderId: id }).strict(), z.object({ publicReference: z.string().trim().min(1).max(40) }).strict()]);
export const unlinkOrderSchema = z.object({ orderId: id });

export const blockSchema = expected;
export const deleteSchema = expected.extend({ reason: z.string().trim().min(2).max(500) });

export function parseWith<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw fromZodError(parsed.error, "Invalid inbox inputs");
  return parsed.data;
}

export const queryOf = (request: Request) => Object.fromEntries(new URL(request.url).searchParams);

/** The domain's context, and what the person may see besides the inbox. */
export async function inboxContext(database: Database, { actor, shop }: AdminExecutionContext) {
  const permissions = await listUserPermissions(database, actor);
  return {
    context: { actor, shop: { id: shop.shopId } },
    rights: {
      canReadCustomers: permissions.includes("customers.read"),
      canWriteCustomers: permissions.includes("customers.write"),
      canReadOrders: permissions.includes("orders.read"),
      canReply: permissions.includes("inbox.reply"),
      canManage: permissions.includes("inbox.manage"),
      canReadWaiting: permissions.includes("waiting_list.read"),
      canWriteWaiting: permissions.includes("waiting_list.write"),
    },
  };
}
