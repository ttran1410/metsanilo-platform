"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { Image as ImageIcon, LoaderCircle, Trash2, UploadCloud } from "lucide-react";
import { AdminNotice, AdminViewOnlyNotice } from "../presentation";

export type MediaItem = {
  id: string;
  url: string;
  altFi: string;
  altEn: string;
  attachmentId?: string;
};

export function ImageDropzone({
  label,
  description,
  currentUrl,
  defaultFallbackUrl = "/metsanilo-leaf.svg",
  onUpload,
  onRemove,
  isUploading,
  disabled,
}: {
  label: string;
  description: string;
  currentUrl?: string | null;
  defaultFallbackUrl?: string;
  onUpload: (file: File, altFi: string, altEn: string) => Promise<void>;
  onRemove?: () => Promise<void>;
  isUploading?: boolean;
  disabled?: boolean;
}) {
  const [isDragOver, setIsDragOver] = useState(false);
  const [altFi, setAltFi] = useState("");
  const [altEn, setAltEn] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const displayUrl = currentUrl || defaultFallbackUrl;

  async function handleFileSelected(file: File) {
    if (!file || disabled) return;
    await onUpload(file, altFi || label, altEn || label);
  }

  return (
    <div className="settings-asset-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="font-bold text-sm text-ink">{label}</h4>
          <p className="text-xs muted">{description}</p>
        </div>
        {currentUrl && onRemove && !disabled && (
          <button
            type="button"
            className="btn btn-secondary text-xs text-danger font-bold py-1 px-2.5"
            onClick={() => void onRemove()}
          >
            <Trash2 aria-hidden="true" /> Remove custom asset
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
        <div className="settings-asset-preview">
          <div className="w-20 h-20 relative flex items-center justify-center rounded-xl overflow-hidden bg-surface border border-line p-2 shadow-2xs">
            <Image src={displayUrl} alt={label} width={80} height={80} unoptimized className="max-w-full max-h-full object-contain" />
          </div>
          <span className="text-[10px] font-bold text-ink/70 mt-1.5 truncate max-w-[140px]">
            {currentUrl ? "Custom asset active" : "Default brand asset"}
          </span>
        </div>

        {!disabled && (
          <>
          <input
            ref={inputRef}
            className="sr-only"
            type="file"
            accept="image/png,image/svg+xml,image/webp,image/x-icon,image/jpeg"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void handleFileSelected(file);
            }}
          />
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              const file = e.dataTransfer.files[0];
              if (file) void handleFileSelected(file);
            }}
            className={`settings-dropzone ${
              isDragOver ? "border-primary bg-primary/5" : "border-line hover:border-primary/50 hover:bg-surface-muted/30"
            }`}
            role="button"
            tabIndex={0}
            onClick={() => inputRef.current?.click()}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") inputRef.current?.click();
            }}
          >
            {isUploading ? <LoaderCircle className="settings-upload-spinner" aria-hidden="true" /> : <UploadCloud aria-hidden="true" />}
            <p className="text-xs font-bold text-ink">
              {isUploading ? "Uploading asset…" : "Drop an image or choose a file"}
            </p>
            <p className="text-[11px] muted mt-0.5">PNG, SVG, WebP, ICO or JPEG · maximum 2 MB</p>
          </div>
          </>
        )}
      </div>
      {!disabled && (
        <div className="settings-alt-grid">
          <label className="field"><span>Alternative text (FI)</span><input value={altFi} onChange={(event) => setAltFi(event.target.value)} placeholder={`${label} suomeksi`} /></label>
          <label className="field"><span>Alternative text (EN)</span><input value={altEn} onChange={(event) => setAltEn(event.target.value)} placeholder={label} /></label>
        </div>
      )}
    </div>
  );
}

const STOREFRONT_PAGES = [
  { key: "hero", label: "Homepage Hero Banner", description: "Hero banner image for storefront homepage." },
  { key: "how-it-works", label: "How It Works Process Media", description: "Process step diagrams and illustrations." },
  { key: "about-us", label: "About Us Story & Forest Media", description: "Forest harvest photos for brand story page." },
] as const;
type StorefrontPageKey = (typeof STOREFRONT_PAGES)[number]["key"];

async function mediaRequest(url: string, options?: RequestInit) {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message ?? body.code ?? "Request failed");
  return body.data;
}

/**
 * The storefront page imagery (hero, How it works, About us). Settings and the Media page both render it,
 * so content creators reach it with `media.read` alone (#603). Uploads and removals need `media.write`.
 */
export function StorefrontMediaManager({ canReadMedia, canManageMedia }: { canReadMedia: boolean; canManageMedia: boolean }) {
  const [media, setMedia] = useState<Partial<Record<StorefrontPageKey, MediaItem[]>>>({});
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState<{ text: string; tone: "success" | "error" } | null>(null);
  const [uploading, setUploading] = useState<StorefrontPageKey | null>(null);

  const load = useCallback(async () => {
    if (!canReadMedia) return;
    try {
      const entries = await Promise.all(STOREFRONT_PAGES.map(async ({ key }) => [key, await mediaRequest(`/api/admin/media?pageKey=${key}`)] as const));
      setMedia(Object.fromEntries(entries));
      setLoadError("");
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load storefront media.");
    }
  }, [canReadMedia]);

  useEffect(() => {
    // Defer the first load out of the effect body, as the rest of the admin loaders do.
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function upload(pageKey: StorefrontPageKey, file: File, altFi: string, altEn: string) {
    setUploading(pageKey);
    try {
      const formData = new FormData();
      formData.append("pageKey", pageKey);
      formData.append("file", file);
      formData.append("altFi", altFi || "Kuva");
      formData.append("altEn", altEn || "Image");
      await mediaRequest("/api/admin/media", { method: "POST", body: formData });
      setMessage({ text: `Media asset uploaded for ${pageKey}.`, tone: "success" });
      await load();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Upload failed", tone: "error" });
    } finally {
      setUploading(null);
    }
  }

  async function remove(pageKey: StorefrontPageKey, attachmentId: string) {
    try {
      await mediaRequest(`/api/admin/media?attachmentId=${attachmentId}`, { method: "DELETE" });
      setMessage({ text: `Media asset deleted for ${pageKey}.`, tone: "success" });
      await load();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not delete media asset", tone: "error" });
    }
  }

  const canEdit = canReadMedia && canManageMedia;
  return (
    <div className="card p-5 flex flex-col gap-5 border border-line">
      <div className="settings-section-heading">
        <span className="admin-section-icon" aria-hidden="true"><ImageIcon /></span>
        <div><h3 className="font-bold text-lg text-ink">Storefront media</h3>
        <p className="text-xs muted">
          Upload managed imagery for the homepage hero, How it works and About us.
        </p>
        </div>
      </div>

      {!canReadMedia ? <AdminNotice tone="warning">You do not have permission to view storefront media.</AdminNotice> : !canManageMedia && <AdminViewOnlyNotice permission="media.write" />}
      {loadError && (
        <AdminNotice tone="error" live>
          {loadError}{" "}
          <button type="button" className="btn btn-secondary text-xs" onClick={() => void load()}>Retry</button>
        </AdminNotice>
      )}
      {message && <AdminNotice tone={message.tone} live>{message.text}</AdminNotice>}

      {STOREFRONT_PAGES.map(({ key, label, description }) => {
        const current = media[key]?.[0];
        return (
          <ImageDropzone
            key={key}
            label={label}
            description={description}
            currentUrl={current?.url}
            defaultFallbackUrl="/metsanilo-leaf.svg"
            onUpload={(file, altFi, altEn) => upload(key, file, altFi, altEn)}
            onRemove={current?.attachmentId ? () => remove(key, current.attachmentId!) : undefined}
            isUploading={uploading === key}
            disabled={!canEdit}
          />
        );
      })}
    </div>
  );
}
