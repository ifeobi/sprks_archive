"use client";

/* ═══ UserAvatar — unified avatar bubble ═══

   Photo if the user has uploaded one (read via useAvatarPhoto(id)),
   otherwise a colour-filled circle with the user's initials — the exact
   same look every previous inline avatar rendered. Single source of
   truth so when photo upload lands everywhere gets it automatically.

   Sized via the `size` prop. `ring` draws a subtle border — used on the
   sidebar footer where the button double-duties as an affordance. */

import { useEffect, useState } from "react";
import { useAvatarPhoto } from "@/data/avatar-photos";

type Size = "xs" | "sm" | "md" | "lg" | "xl";

type Props = {
  /** Store key for photo lookup. Undefined = no photo ever renders. */
  id?: string;
  initials: string;
  /** Hex or any valid CSS colour — drives the fallback circle background. */
  color: string;
  /** Full name used as <img alt>. Falls back to initials when absent. */
  name?: string;
  size?: Size;
  /** Exact pixel diameter — overrides `size`'s preset px for tight inline
      spots (e.g. a 14px assignee chip). Initials text still scales by `size`. */
  px?: number;
  /** Extra classes — use sparingly; sizing/shape is already handled. */
  className?: string;
  /** Draw a 2px ring around the bubble. */
  ring?: boolean;
  /** Tone of the ring when `ring` is true. Defaults to the neutral border. */
  ringClass?: string;
};

const SIZE_MAP: Record<Size, { px: number; text: string }> = {
  xs: { px: 20, text: "text-[8px]" },
  sm: { px: 24, text: "text-[9px]" },
  md: { px: 28, text: "text-[10px]" },
  lg: { px: 32, text: "text-[10px]" },
  xl: { px: 56, text: "text-[16px]" },
};

export function UserAvatar({
  id,
  initials,
  color,
  name,
  size = "md",
  px,
  className = "",
  ring = false,
  ringClass = "ring-1 ring-gray-200",
}: Props) {
  const photo = useAvatarPhoto(id);
  const s = SIZE_MAP[size];
  const dim = px ?? s.px;
  const base = `rounded-full flex items-center justify-center shrink-0 overflow-hidden ${ring ? ringClass : ""} ${className}`;

  /* A broken/missing photo URL must never render an empty box — fall back
     to the colour+initials circle. Reset the flag when the photo changes
     so a re-upload after a failure gets a fresh attempt. */
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [photo]);

  if (photo && !broken) {
    return (
      <div
        className={base}
        style={{ width: dim, height: dim }}
        aria-label={name ?? initials}
      >
        <img
          src={photo}
          alt={name ?? initials}
          className="w-full h-full object-cover"
          draggable={false}
          onError={() => setBroken(true)}
        />
      </div>
    );
  }

  return (
    <div
      className={`${base} ${s.text} text-white font-semibold`}
      style={{ width: dim, height: dim, backgroundColor: color }}
      aria-label={name ?? initials}
    >
      {initials}
    </div>
  );
}
