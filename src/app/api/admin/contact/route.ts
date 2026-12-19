import { GET as getShopSettings, PUT as putShopSettings } from "@/app/api/admin/shop-settings/route";

export const runtime = "nodejs";

// Deprecated alias of /api/admin/shop-settings, kept for existing clients.
function withSuccessor(response: Response) {
  response.headers.set("Deprecation", "true");
  response.headers.set("Link", '</api/admin/shop-settings>; rel="successor-version"');
  return response;
}

export async function GET(request: Request) {
  return withSuccessor(await getShopSettings(request));
}

export async function PUT(request: Request) {
  return withSuccessor(await putShopSettings(request));
}
