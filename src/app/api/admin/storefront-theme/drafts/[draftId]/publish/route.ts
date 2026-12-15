import { z } from "zod";
import { DomainError } from "@/domain/errors";
import { executeStorefrontThemeLifecycle } from "../../../lifecycle";

export async function POST(request: Request, { params }: { params: Promise<{ draftId: string }> }) {
  return executeStorefrontThemeLifecycle(request, async () => {
    const { draftId } = await params;
    const parsedId = z.string().uuid().safeParse(draftId);
    if (!parsedId.success) throw new DomainError("VALIDATION_ERROR", "Invalid theme lifecycle action", 422);
    return { action: "publish", draftId: parsedId.data };
  });
}
