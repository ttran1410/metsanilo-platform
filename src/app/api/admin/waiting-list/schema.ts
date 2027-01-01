import { z } from "zod";
import type { Database } from "@/db/client";
import { hasUserPermission } from "@/domain/access";
import { fromZodError } from "@/domain/errors";
import { withConversations } from "@/domain/inbox/views";
import { EXTERNAL_IDEMPOTENCY_KEY_MIN_LENGTH, IDEMPOTENCY_KEY_MAX_LENGTH } from "@/domain/order-input";
import { withOwnOrders } from "@/domain/waiting-list";
import { WAITING_LINK_ACTIONS, WAITING_LIST_ACTIONS, WAITING_LIST_ASKED_VIA, WAITING_LIST_STAFF_SOURCES, WAITING_LIST_VIEWS, type WaitingListView } from "@/domain/waiting-list-values";
import type { AdminExecutionContext } from "../module";

const expected = { expectedVersion: z.number().int().positive() };

export const addCommand = z.object({
  productId: z.string().min(1),
  packageId: z.string().min(1),
  quantity: z.number().int().min(1).max(100),
  fulfillmentDate: z.iso.date(),
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(1).max(40),
  language: z.enum(["fi", "en"]),
  source: z.enum(WAITING_LIST_STAFF_SOURCES).optional(),
  /** "Add to waiting list" in a conversation (#1207): the place is linked to it, and came in on the website. */
  conversationId: z.string().min(1).max(100).optional(),
  idempotencyKey: z.string().trim().min(EXTERNAL_IDEMPOTENCY_KEY_MIN_LENGTH).max(IDEMPOTENCY_KEY_MAX_LENGTH),
}).refine(({ source, conversationId }) => (source === undefined) === (conversationId !== undefined), { path: ["source"], message: "Give a source or a conversation" });

export const linkCommand = z.discriminatedUnion("action", [
  z.object({ ...expected, action: z.enum(["LINK", "REFUSE_LINK"]), conversationId: z.string().min(1).max(100) }),
  z.object({ ...expected, action: z.enum(["UNLINK", "UNDO_LINK"]) }),
]);
export const isLinkAction = (value: unknown) => WAITING_LINK_ACTIONS.some((action) => action === (value as { action?: unknown } | null)?.action);

export const changeCommand = z.object({ ...expected, action: z.enum(WAITING_LIST_ACTIONS), via: z.enum(WAITING_LIST_ASKED_VIA).optional(), otherDay: z.boolean().optional() });

export const deleteCommand = z.object({ ...expected, reason: z.string() });

export const filterSchema = z.object({ view: z.enum(WAITING_LIST_VIEWS).optional(), productId: z.string().min(1).optional(), date: z.iso.date().optional() });

/** At most 62 days, the longest view of Availability. */
export const daysQuery = z.object({ from: z.iso.date(), to: z.iso.date(), productId: z.string().min(1).optional() })
  .refine(({ from, to }) => from <= to && (Date.parse(to) - Date.parse(from)) / 86_400_000 <= 62, { message: "Choose at most 62 days", path: ["to"] });

/** The places as the person may see them: the conversation only with `inbox.read`, and a suggestion also with `customers.read` (#1207); their orders only with `orders.read` (#1414). */
export async function shownPlaces<Place extends { id: string; phone: string; productId: string; view: WaitingListView }>(database: Database, { actor, shop }: AdminExecutionContext, places: Place[], canReadCustomers: boolean) {
  const shown = await hasUserPermission(database, actor, "orders.read") ? await withOwnOrders(database, shop.shopId, places) : places;
  return await hasUserPermission(database, actor, "inbox.read") ? withConversations(database, { actor, shop: { id: shop.shopId } }, shown, { canReadCustomers }) : shown;
}

export function parseWith<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw fromZodError(parsed.error, "Invalid waiting list inputs");
  return parsed.data;
}
