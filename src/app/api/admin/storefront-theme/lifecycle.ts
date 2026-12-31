import { z } from "zod";
import { publishAdminStorefrontThemeDraft, rollbackAdminStorefrontTheme } from "@/domain/admin-storefront-theme-actions";
import { DomainError } from "@/domain/errors";
import { executeAdminRoute } from "../module";

/** Both together; the domain checks that the theme is one of the look's own. */
export const requestedAppearance = z.object({ lookKey: z.string(), themeKey: z.string() });
const publishCommand = requestedAppearance.extend({ action: z.literal("publish"), draftId: z.string().uuid() });
const rollbackCommand = z.object({ action: z.literal("rollback"), versionId: z.string().uuid() });
const lifecycleCommand = z.union([publishCommand, rollbackCommand]);

export type StorefrontThemeLifecycleCommand = z.infer<typeof lifecycleCommand>;

export function parseStorefrontThemeLifecycleCommand(value: unknown): StorefrontThemeLifecycleCommand {
  const parsed = lifecycleCommand.safeParse(value);
  if (!parsed.success) throw new DomainError("VALIDATION_ERROR", "Invalid theme lifecycle action", 422);
  return parsed.data;
}

export function executeStorefrontThemeLifecycle(
  request: Request,
  parse: (request: Request) => Promise<StorefrontThemeLifecycleCommand>,
) {
  return executeAdminRoute(request, {
    permission: "theme.manage",
    parse,
    run: async (command, { database, context }) => {
      const actionContext = { actor: context.actor, shop: { id: context.shop.shopId } };
      if (command.action === "publish") {
        return publishAdminStorefrontThemeDraft(database, actionContext, command.draftId, command);
      }
      return rollbackAdminStorefrontTheme(database, actionContext, command.versionId);
    },
  });
}
