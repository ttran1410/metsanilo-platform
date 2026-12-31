import { headers } from "next/headers";
import { CHAT_COOKIE } from "@/lib/browser-storage";

/** Whether this browser has written to staff (#1205). Only yes or no goes to the page: scripts cannot read the cookie, and must not get its key. */
export async function hasChatCookie() {
  return (await headers()).get("cookie")?.split(/;\s*/).some((item) => item.startsWith(`${CHAT_COOKIE}=`) && item.length > CHAT_COOKIE.length + 1) ?? false;
}
