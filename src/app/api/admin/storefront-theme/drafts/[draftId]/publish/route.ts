import { parseJson } from "../../../../module";
import { executeStorefrontThemeLifecycle, parseStorefrontThemeLifecycleCommand } from "../../../lifecycle";

/** Takes the theme the person reviewed, `{ themeKey }`; another theme in the draft by now is a `409 STALE_VERSION` (#809). */
export async function POST(request: Request, { params }: { params: Promise<{ draftId: string }> }) {
  return executeStorefrontThemeLifecycle(request, async (incoming) => {
    const { draftId } = await params;
    const body = await parseJson<{ themeKey?: unknown } | null>(incoming);
    return parseStorefrontThemeLifecycleCommand({ action: "publish", draftId, themeKey: body?.themeKey });
  });
}
