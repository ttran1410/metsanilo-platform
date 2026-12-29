import { AdminRequestError, adminRequest } from "../shared/admin-response";

/** A photo as `GET /api/admin/media` and the products list it. */
export type Photo = { id: string; attachmentId: string; url: string; altFi: string; altEn: string; sizeBytes: number; isPrimary: boolean };
export type PhotoTexts = { altFi: string; altEn: string };

const change = (attachmentId: string, body: unknown) => adminRequest(`/api/admin/media/${encodeURIComponent(attachmentId)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
export const loadPagePhoto = async (pageKey: string) => (await adminRequest<Photo[]>(`/api/admin/media?pageKey=${pageKey}`, { cache: "no-store" }))[0] ?? null;
export const loadProductPhotos = (productId: string) => adminRequest<Photo[]>(`/api/admin/media?productId=${encodeURIComponent(productId)}`, { cache: "no-store" });
export const savePhotoTexts = (attachmentId: string, texts: PhotoTexts) => change(attachmentId, { action: "metadata", ...texts });
export const makePhotoMain = (attachmentId: string) => change(attachmentId, { action: "primary" });
export const reorderPhotos = (attachmentIds: string[]) => change(attachmentIds[0], { action: "reorder", attachmentIds });
/** `replacementAttachmentId` becomes the main photo in the same step. */
export function removePhoto(attachmentId: string, replacementAttachmentId?: string) {
  return adminRequest(`/api/admin/media?${new URLSearchParams({ attachmentId, ...(replacementAttachmentId && { replacementAttachmentId }) })}`, { method: "DELETE" });
}
/** A page has one picture, so a new one takes the place of the old one. A product gets another photo. */
export function sendPhoto(owner: { productId: string } | { pageKey: string }, file: File, texts: PhotoTexts) {
  const form = new FormData();
  for (const [name, value] of Object.entries({ ...owner, ...texts })) form.append(name, value);
  form.append("file", file);
  return adminRequest("/api/admin/media", { method: "POST", body: form });
}

/** No usable answer came, so the change may have happened. */
export const isUnanswered = (error: unknown) => !(error instanceof AdminRequestError) || error.status >= 500 || !error.code;
export function photoFailure(error: unknown) {
  if (!(error instanceof AdminRequestError)) return "The connection failed.";
  return isUnanswered(error) ? "The shop did not answer." : `${error.message.replace(/\.$/, "")}.`;
}
