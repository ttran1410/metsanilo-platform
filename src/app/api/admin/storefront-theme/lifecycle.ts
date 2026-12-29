import { z } from "zod";
import { publishAdminStorefrontThemeDraft, rollbackAdminStorefrontTheme } from "@/domain/admin-storefront-theme-actions";
import { DomainError } from "@/domain/errors";
import { STOREFRONT_THEME_KEYS } from "@/domain/storefront-themes";
import { executeAdminRoute } from "../module";

const publishCommand = z.object({ action: z.literal("publish"), draftId: z.string().uuid(), themeKey: z.enum(STOREFRONT_THEME_KEYS) });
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
        return publishAdminStorefrontThemeDraft(database, actionContext, command.draftId, command.themeKey);
      }
      return rollbackAdminStorefrontTheme(database, actionContext, command.versionId);
    },
  });
}
