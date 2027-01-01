import { DomainError } from "@/domain/errors";
import { executeAdminRoute } from "../module";
import { MEDIA_ALT_MAX_LENGTH, MEDIA_MAX_BYTES } from "@/lib/media-limits";
import { deleteAdminMediaAttachment, listAdminMedia, uploadAdminMedia } from "@/domain/admin-media-actions";

export const runtime = "nodejs";
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/svg+xml", "image/x-icon"]);

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "media.read",
    parse: async () => new URL(request.url).searchParams,
    run: async (searchParams, { database, context: { actor, shop } }) => {
      const productId = searchParams.get("productId");
      const pageKey = searchParams.get("pageKey");
      return listAdminMedia(database, { actor, shop: { id: shop.shopId } }, { productId, pageKey });
    },
  });
}

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "media.write",
    parse: async (incoming) => {
      const form = await incoming.formData().catch(() => { throw new DomainError("VALIDATION_ERROR", "Invalid form request body", 422); });
      const productId = String(form.get("productId") ?? "").trim() || null;
      const pageKey = String(form.get("pageKey") ?? "").trim() || null;
      const file = form.get("file");
      const altFi = String(form.get("altFi") ?? "Kuva").trim();
      const altEn = String(form.get("altEn") ?? "Image").trim();
      if (!(file instanceof File) || (!productId && !pageKey)) throw new DomainError("VALIDATION_ERROR", "Image file and either product or page key are required", 422);
      if (!IMAGE_TYPES.has(file.type)) throw new DomainError("VALIDATION_ERROR", "Unsupported image type", 422);
      if (file.size > MEDIA_MAX_BYTES) throw new DomainError("VALIDATION_ERROR", "Images must be 2 MB or smaller", 422);
      const wrongAlt = Object.entries({ altFi, altEn }).filter(([, text]) => !text || text.length > MEDIA_ALT_MAX_LENGTH);
      if (wrongAlt.length > 0) throw new DomainError("VALIDATION_ERROR", "Finnish and English alt text are required", 422, Object.fromEntries(wrongAlt.map(([field]) => [field, `Write 1 to ${MEDIA_ALT_MAX_LENGTH} characters.`])));
      return { productId, pageKey, file, altFi, altEn };
    },
    run: async (input, { database, context: { actor, shop } }) => uploadAdminMedia(database, { actor, shop: { id: shop.shopId } }, input),
  });
}

export async function DELETE(request: Request) {
  return executeAdminRoute(request, {
    permission: "media.write",
    parse: async (incoming) => {
      const { searchParams } = new URL(incoming.url);
      const attachmentId = searchParams.get("attachmentId");
      if (!attachmentId) throw new DomainError("VALIDATION_ERROR", "Attachment id is required", 422);
      return { attachmentId, replacementAttachmentId: searchParams.get("replacementAttachmentId") || undefined };
    },
    run: async (input, { database, context: { actor, shop } }) => deleteAdminMediaAttachment(database, { actor, shop: { id: shop.shopId } }, input),
  });
}

