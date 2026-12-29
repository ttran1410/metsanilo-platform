import { useEffect, useRef, useState } from "react";
import { MEDIA_MAX_BYTES } from "@/lib/media-limits";

/** Photos of a product. An iPhone turns its own HEIC photos into JPEG when the list leaves HEIC out. */
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
/** A logo or icon can also be a drawing. Those are sent as they are. */
export const PICTURE_TYPES = [...PHOTO_TYPES, "image/svg+xml", "image/x-icon"];
/** Longest side in pixels, tried in turn until the file is small enough. */
const SIDES = [2400, 1800, 1200, 800];
const EXTENSIONS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** A file the server accepts. `url` shows it on this page and must be revoked. */
export type ReadyPhoto = { file: File; url: string; /** The name of the chosen file. */ name: string };
export class PhotoProblem extends Error {
  constructor(readonly title: string, readonly text: string) { super(`${title} ${text}`); }
}

async function shrink(image: HTMLImageElement, name: string, type: string) {
  const { naturalWidth, naturalHeight } = image;
  for (const side of SIDES) {
    const scale = Math.min(1, side / Math.max(naturalWidth, naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(naturalWidth * scale);
    canvas.height = Math.round(naturalHeight * scale);
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
    // Safari cannot write WebP and answers with PNG, so the name follows what came out.
    if (blob && blob.size <= MEDIA_MAX_BYTES) return new File([blob], `${name.replace(/\.[^.]*$/, "")}.${EXTENSIONS[blob.type]}`, { type: blob.type });
  }
  throw new PhotoProblem(`${name} is too large.`, "It could not be made small enough. Choose another photo.");
}

/** Opens the chosen file and makes a photo over the server's limit smaller. Throws a `PhotoProblem` that names the file. */
export async function readyPhoto(file: File, types: string[]): Promise<ReadyPhoto> {
  const { name, type, size } = file;
  const drawings = types.includes("image/svg+xml");
  const choose = drawings ? "Choose a PNG, SVG, WebP, ICO or JPG file." : "Choose a JPG, PNG or WebP file.";
  const heic = /^image\/hei[cf]/.test(type) || /\.hei[cf]$/i.test(name);
  if (!types.includes(type) && !heic) throw new PhotoProblem(type.startsWith("image/") ? `${name} cannot be used here.` : `${name} is not a ${drawings ? "picture" : "photo"}.`, choose);
  if (!PHOTO_TYPES.includes(type) && !heic) {
    if (size > MEDIA_MAX_BYTES) throw new PhotoProblem(`${name} is too large.`, "Choose a file of at most 2 MB.");
    return { file, url: URL.createObjectURL(file), name };
  }
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw heic ? new PhotoProblem(`This browser cannot open ${name}.`, choose) : new PhotoProblem(`${name} did not open.`, "The file may be damaged. Choose another one.");
  }
  if (!heic && size <= MEDIA_MAX_BYTES) return { file, url, name };
  try {
    const smaller = await shrink(image, name, heic || type === "image/jpeg" ? "image/jpeg" : "image/webp");
    return { file: smaller, url: URL.createObjectURL(smaller), name };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The photo somebody is adding. A file that cannot be used leaves the one before in place. */
export function usePhoto(types: string[]) {
  const [photo, setPhoto] = useState<ReadyPhoto | null>(null);
  const [problem, setProblem] = useState<PhotoProblem | null>(null);
  const [reading, setReading] = useState(false);
  // Only the newest choice counts.
  const asked = useRef(0);
  const url = photo?.url;
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  useEffect(() => () => { asked.current += 1; }, []);

  async function read(files: ArrayLike<File> | null) {
    if (!files?.length) return;
    const own = ++asked.current;
    setProblem(null);
    if (files.length > 1) return setProblem(new PhotoProblem("Add one photo at a time.", "Nothing was added."));
    setReading(true);
    try {
      const ready = await readyPhoto(files[0], types);
      if (own === asked.current) setPhoto(ready); else URL.revokeObjectURL(ready.url);
    } catch (error) {
      if (own === asked.current) setProblem(error instanceof PhotoProblem ? error : new PhotoProblem("The photo did not open.", "Choose another one."));
    } finally {
      if (own === asked.current) setReading(false);
    }
  }
  function clear() {
    asked.current += 1;
    setPhoto(null);
    setProblem(null);
    setReading(false);
  }
  return { photo, problem, reading, read, clear };
}
