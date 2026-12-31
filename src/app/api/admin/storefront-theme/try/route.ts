import { TRY_LOOK_COOKIE } from "@/lib/browser-storage";
import { executeAdminRoute } from "../../module";

export const runtime = "nodejs";

/** Lets this browser show the draft in the shop. The cookie gives no right: the shop checks `theme.manage` on every page (`_shop/try-look.ts`). */
const respond = (request: Request, cookie: string) => executeAdminRoute(request, {
  permission: "theme.manage",
  run: async () => null,
  headers: { "Set-Cookie": `${TRY_LOOK_COOKIE}=${cookie}; Path=/; HttpOnly; SameSite=Lax${new URL(request.url).protocol === "https:" ? "; Secure" : ""}` },
});

/** Without an age, so it is gone when the browser closes. */
export const POST = (request: Request) => respond(request, "1");
export const DELETE = (request: Request) => respond(request, "; Max-Age=0");
