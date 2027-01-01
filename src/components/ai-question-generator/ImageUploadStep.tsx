"use client";

import React, { useState, useRef } from "react";
import { Upload, Image as ImageIcon, X, AlertCircle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { apiErrorMessage } from "@/lib/api/client-error";

/** One uploaded source image in a multimodal generation session. */
export interface AiImageItem {
  imageId: string;
  fileName: string;
  fileUrl: string;
  mimeType: string;
  fileSize: number;
  isDuplicate?: boolean;
}

interface Props {
  /** Controlled by the parent, like the PDF sources. */
  images: AiImageItem[];
  onImagesChange: (images: AiImageItem[]) => void;
}

const ACCEPT = "image/jpeg,image/png,image/webp";
const MAX_SIZE = 10 * 1024 * 1024;

export function ImageUploadStep({ images, onImagesChange }: Props) {
  const [uploading, setUploading] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  async function uploadOne(file: File): Promise<AiImageItem | null> {
    if (file.size > MAX_SIZE) {
      toast.error(`${file.name}: image is larger than 10MB.`);
      return null;
    }
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/team/ai-questions/upload-image", { method: "POST", body: fd });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success) {
      toast.error(`${file.name}: ${apiErrorMessage(json) || "upload failed"}`);
      return null;
    }
    return {
      imageId: json.data.imageId,
      fileName: json.data.fileName,
      fileUrl: json.data.fileUrl,
      mimeType: json.data.mimeType,
      fileSize: json.data.fileSize,
      isDuplicate: json.data.isDuplicate,
    };
  }

  async function handleFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList).filter((f) =>
      ["image/jpeg", "image/jpg", "image/png", "image/webp"].includes((f.type || "").toLowerCase())
    );
    if (files.length === 0) {
      setError("Only JPG, PNG or WEBP images are supported.");
      return;
    }
    setError(null);
    setUploading(true);
    setPendingCount(files.length);

    const added: AiImageItem[] = [];
    const existingIds = new Set(images.map((i) => i.imageId));
    for (const file of files) {
      const item = await uploadOne(file);
      setPendingCount((n) => Math.max(0, n - 1));
      if (item && !existingIds.has(item.imageId)) {
        existingIds.add(item.imageId);
        added.push(item);
      }
    }
    if (added.length > 0) {
      onImagesChange([...images, ...added]);
      const dupes = added.filter((a) => a.isDuplicate).length;
      toast.success(`${added.length} image(s) added${dupes ? ` (${dupes} already uploaded earlier)` : ""}.`);
    }
    setUploading(false);
    setPendingCount(0);
    if (inputRef.current) inputRef.current.value = "";
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    if (uploading) return;
    if (e.dataTransfer.files?.length) handleFiles(e.dataTransfer.files);
  }

  function removeImage(imageId: string) {
    onImagesChange(images.filter((i) => i.imageId !== imageId));
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-gray-800">
        <ImageIcon className="h-4 w-4 text-purple-600" />
        <span>Add Source Images (diagrams, tables, graphs) — optional</span>
      </div>
      <p className="mb-3 text-xs text-gray-500">
        Upload NCERT diagrams, labelled figures, tables or graphs. The AI reads these as visual
        source material to create diagram- and table-based questions. JPG, PNG or WEBP, up to 10MB each.
      </p>

      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        onClick={() => !uploading && inputRef.current?.click()}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 py-6 text-center transition ${
          uploading ? "border-gray-200 bg-gray-50" : "border-purple-200 bg-purple-50/40 hover:bg-purple-50"
        }`}
      >
        {uploading ? (
          <>
            <Loader2 className="mb-2 h-6 w-6 animate-spin text-purple-500" />
            <span className="text-sm text-gray-600">Uploading… {pendingCount} left</span>
          </>
        ) : (
          <>
            <Upload className="mb-2 h-6 w-6 text-purple-400" />
            <span className="text-sm font-medium text-gray-700">Click or drop images here</span>
            <span className="mt-0.5 text-xs text-gray-400">Select multiple at once</span>
          </>
        )}
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          multiple
          className="hidden"
          onChange={(e) => e.target.files && handleFiles(e.target.files)}
        />
      </div>

      {error && (
        <div className="mt-2 flex items-center gap-1.5 text-xs text-red-600">
          <AlertCircle className="h-3.5 w-3.5" />
          <span>{error}</span>
        </div>
      )}

      {images.length > 0 && (
        <div className="mt-4">
          <div className="mb-2 text-xs font-medium text-gray-600">{images.length} image(s) added</div>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5">
            {images.map((img) => (
              <div key={img.imageId} className="group relative overflow-hidden rounded-lg border border-gray-200">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img.fileUrl} alt={img.fileName} className="h-24 w-full bg-gray-50 object-contain" />
                <button
                  type="button"
                  onClick={() => removeImage(img.imageId)}
                  className="absolute right-1 top-1 rounded-full bg-black/60 p-1 text-white opacity-0 transition group-hover:opacity-100"
                  title="Remove"
                >
                  <X className="h-3 w-3" />
                </button>
                <div className="truncate px-1.5 py-1 text-[10px] text-gray-500" title={img.fileName}>
                  {img.fileName}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
