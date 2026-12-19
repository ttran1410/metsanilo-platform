import { z } from "zod";
import { DomainError } from "@/domain/errors";
import {
  isStorefrontThemeKey,
} from "@/domain/storefront-themes";
import { discardAdminStorefrontThemeDraft, getAdminStorefrontTheme, saveAdminStorefrontThemeDraft } from "@/domain/admin-storefront-theme-actions";
import { executeAdminRoute, parseJson } from "../module";
import { executeStorefrontThemeLifecycle, parseStorefrontThemeLifecycleCommand } from "./lifecycle";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    // The theme page opens with theme.manage alone (#603); Settings readers still see it there.
    permissions: ["settings.read", "theme.manage"],
    parse: async () => undefined,
    run: async (_input, { database, context }) => getAdminStorefrontTheme(database, { actor: context.actor, shop: { id: context.shop.shopId } }),
  });
}

export async function PUT(request: Request) {
  return executeAdminRoute(request, {
    permission: "theme.manage",
    parse: async (incoming) => parseJson<{ themeKey?: unknown }>(incoming),
    run: async (body, { database, context }) => {
      if (!isStorefrontThemeKey(body.themeKey)) {
        throw new DomainError("VALIDATION_ERROR", "Select one of the supported storefront themes", 422, {
          themeKey: "Unsupported storefront theme",
        });
      }
      return saveAdminStorefrontThemeDraft(database, { actor: context.actor, shop: { id: context.shop.shopId } }, body.themeKey);
    },
  });
}

export async function POST(request: Request) {
  return executeStorefrontThemeLifecycle(request, async (incoming) => {
    const body = await parseJson<unknown>(incoming);
    return parseStorefrontThemeLifecycleCommand(body);
  });
}

export async function DELETE(request: Request) {
  return executeAdminRoute(request, {
    permission: "theme.manage",
    parse: async () => new URL(request.url).searchParams.get("draftId"),
    run: async (draftId, { database, context }) => {
      if (!draftId || !z.string().uuid().safeParse(draftId).success) {
        throw new DomainError("VALIDATION_ERROR", "A valid draft ID is required", 422);
      }
      return discardAdminStorefrontThemeDraft(database, { actor: context.actor, shop: { id: context.shop.shopId } }, draftId);
    },
  });
}

