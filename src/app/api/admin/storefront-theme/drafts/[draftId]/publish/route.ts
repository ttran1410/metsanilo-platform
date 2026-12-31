import { parseJson } from "../../../../module";
import { executeStorefrontThemeLifecycle, parseStorefrontThemeLifecycleCommand } from "../../../lifecycle";

/** Takes the look and theme the person reviewed, `{ lookKey, themeKey }`; another choice in the draft by now is a `409 STALE_VERSION` (#809). */
export async function POST(request: Request, { params }: { params: Promise<{ draftId: string }> }) {
  return executeStorefrontThemeLifecycle(request, async (incoming) => {
    const { draftId } = await params;
    const body = await parseJson<{ lookKey?: unknown; themeKey?: unknown } | null>(incoming);
    return parseStorefrontThemeLifecycleCommand({ action: "publish", draftId, lookKey: body?.lookKey, themeKey: body?.themeKey });
  });
}
