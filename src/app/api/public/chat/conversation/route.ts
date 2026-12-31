import { db } from "@/db/client";
import { endVisitorConversation, readVisitorConversation } from "@/domain/inbox/visitor";
import { visitorRoute } from "../visitor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The visitor's own messages and staff's answers (#1205). Works also while messages to staff are off, so staff can finish. */
export const GET = (request: Request) => visitorRoute(request, async (key) => ({ data: await readVisitorConversation(db(), key) }));

/** Ends the chat on this device. The same answer with and without a conversation. */
export const DELETE = (request: Request) => visitorRoute(request, async (key) => {
  await endVisitorConversation(db(), key);
  return { data: null, cookie: null };
});
