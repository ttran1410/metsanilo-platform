import { db } from "@/db/client";
import { assertOperationalAccess, requirePermission } from "@/domain/access";

/** A preview of a look answers while the chat is off and saves nothing, so only staff who may change the look can ask for one (#1200). */
export async function assertMayPreview(request: Request) {
  assertOperationalAccess(await requirePermission(db(), request, "theme.manage"));
}
