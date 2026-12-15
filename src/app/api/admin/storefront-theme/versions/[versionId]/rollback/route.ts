import { z } from "zod";
import { DomainError } from "@/domain/errors";
import { executeStorefrontThemeLifecycle } from "../../../lifecycle";

export async function POST(request: Request, { params }: { params: Promise<{ versionId: string }> }) {
  return executeStorefrontThemeLifecycle(request, async () => {
    const { versionId } = await params;
    const parsedId = z.string().uuid().safeParse(versionId);
    if (!parsedId.success) throw new DomainError("VALIDATION_ERROR", "Invalid theme lifecycle action", 422);
    return { action: "rollback", versionId: parsedId.data };
  });
}
