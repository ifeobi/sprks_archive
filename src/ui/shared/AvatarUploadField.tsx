"use client";

/* ═══ AvatarUploadField — set a teammate's profile photo ═══

   Used by the canonical team editor (Operations EditPersonDrawer).
   Click or drag-drop an image → it's centre-cropped to a 256×256 JPEG
   (fileToAvatarDataUrl) and written to the shared avatar store keyed by
   the teammate's id, so it shows everywhere their avatar appears.

   The colour swatches below this in the drawer stay as the no-photo
   fallback; Remove clears the photo back to colour+initials. */

import { useRef, useState } from "react";
import { UserAvatar } from "@/ui/shared/UserAvatar";
import {
  fileToAvatarDataUrl,
  setAvatarPhoto,
  useAvatarPhoto,
} from "@/data/avatar-photos";

type Props = {
  /** Roster id of the teammate being edited. Must be truthy. */
  userId: string;
  initials: string;
  color: string;
  name?: string;
};

const btnCls =
  "text-[11px] px-2 py-1 rounded border border-gray-200 text-gray-700 hover:bg-gray-50 w-fit disabled:opacity-50";

export function AvatarUploadField({ userId, initials, color, name }: Props) {
  const photo = useAvatarPhoto(userId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function pick(file: File | undefined | null) {
    if (!file) return;
    setBusy(true);
    const dataUrl = await fileToAvatarDataUrl(file);
    setBusy(false);
    if (dataUrl) setAvatarPhoto(userId, dataUrl);
  }

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void pick(e.dataTransfer.files?.[0]);
        }}
        className="relative group rounded-full shrink-0"
        aria-label={photo ? "Replace photo" : "Add photo"}
        title={photo ? "Replace photo" : "Add photo"}
      >
        <UserAvatar
          id={userId}
          initials={initials}
          color={color}
          name={name}
          size="xl"
        />
        <span className="absolute inset-0 rounded-full bg-black/45 text-white text-[9px] font-medium flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
          {busy ? "…" : photo ? "Replace" : "Add photo"}
        </span>
      </button>

      <div className="flex flex-col gap-1">
        <button
          type="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          className={btnCls}
        >
          {photo ? "Replace photo" : "Upload photo"}
        </button>
        {photo && (
          <button
            type="button"
            onClick={() => setAvatarPhoto(userId, undefined)}
            className={btnCls + " text-gray-500"}
          >
            Remove
          </button>
        )}
        <span className="text-[10px] text-gray-400">
          Shown everywhere; falls back to the colour below.
        </span>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          void pick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}
