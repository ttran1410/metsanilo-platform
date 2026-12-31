import { hasAdminPermission } from "../../portal-auth";
import { AdminRouteFrame } from "../../route-frame";
import { BotAnswersWorkspace } from "./bot-answers-workspace";

export const dynamic = "force-dynamic";

/** The website chat's answers, under Inbox (#1206). It opens also before the chat is on, so they can be prepared. */
export default async function BotAnswersPage() {
  return <AdminRouteFrame permission="inbox.read" title="Bot answers"><BotAnswersWorkspace canManage={await hasAdminPermission("inbox.manage")} /></AdminRouteFrame>;
}
