import { db } from "@/db/client";
import { fromZodError } from "@/domain/errors";
import { markSeenByVisitor } from "@/domain/inbox/visitor";
import { parseJson } from "../../../../request";
import { MAX_BODY_BYTES, seenInput } from "../../schema";
import { visitorRoute } from "../../visitor";

export const runtime = "nodejs";

/** The browser showed the answers up to `messageId` (#1205), so staff see "seen". */
export async function POST(request: Request) {
  return visitorRoute(request, async (key) => {
    const parsed = seenInput.safeParse(await parseJson<unknown>(request, { maxBytes: MAX_BODY_BYTES }));
    if (!parsed.success) throw fromZodError(parsed.error, "Invalid message");
    await markSeenByVisitor(db(), key, parsed.data.messageId);
    return { data: null };
  });
}
