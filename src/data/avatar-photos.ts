/* ═══ Avatar photos — team profile pictures (shared) ═══

   Each photo is a 256×256 JPEG, set either by the person from the Account
   page or for any teammate from the team Edit panel. Every avatar render
   site reads through `useAvatarPhoto(userId)` so a change propagates
   immediately.

   SHARED BACKING (migration 0106): the canonical store is Supabase — the
   `avatars` bucket holds the bytes, `user_avatars` maps id -> public URL.
   localStorage here is an instant-paint cache: reads stay synchronous,
   writes update the cache immediately and mirror to Supabase fire-and-
   forget, and the cache is seeded from the server once at startup so a
   photo set on one device shows for the whole team on every device. When
   Supabase is unreachable it degrades to the old per-browser behaviour.

   Same shape as user-overrides.ts: read/write helpers + a custom event so
   subscribers re-render without a page reload. `useSyncExternalStore`
   wraps the event so components stay hydration-safe (server snapshot
   returns undefined; client snapshot reads localStorage on mount). */

import { useSyncExternalStore } from "react";
import {
  uploadAvatar,
  removeAvatar,
  fetchAllAvatars,
} from "@/lib/storage/avatarUpload";
import { supabaseConfigured } from "@/lib/supabase/client";

const PHOTOS_KEY = "sprks.avatar-photos.v1";
const EVENT = "sprks-avatar-photos-changed";

type PhotoMap = Record<string, string>;

/* Ids written THIS session — seeding from the server must never clobber a
   photo the operator just set while the upload mirror is still in flight. */
const localDirty = new Set<string>();

/* Monotonic per-id write counter. Every set/remove bumps it; an in-flight
   mirror captures its value and checks it (isStale) before each server step,
   so a quick re-pick or remove supersedes the older write on the server too —
   not just in this tab. */
const writeSeq = new Map<string, number>();

function readPhotos(): PhotoMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(PHOTOS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writePhotos(next: PhotoMap) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PHOTOS_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* quota / private mode — fail silent, avatar just stays on initials */
  }
}

export function getAvatarPhoto(id: string): string | undefined {
  return readPhotos()[id];
}

export function setAvatarPhoto(id: string, dataUrl: string | undefined) {
  const all = readPhotos();
  localDirty.add(id);
  const seq = (writeSeq.get(id) ?? 0) + 1;
  writeSeq.set(id, seq);
  const isStale = () => writeSeq.get(id) !== seq;
  if (dataUrl === undefined || dataUrl === "") {
    delete all[id];
    writePhotos(all);
    void removeAvatar(id, isStale); // shared: drop from bucket + table
  } else {
    const sent = dataUrl;
    all[id] = sent;
    writePhotos(all); // instant paint from the data URL
    // Shared mirror: upload the bytes, then swap the local value to the
    // stable public URL so this browser matches what teammates see.
    void uploadAvatar(id, sent, isStale).then((url) => {
      if (!url) return;
      const cur = readPhotos();
      // The operator may have removed or re-picked the photo while the upload
      // was in flight — only promote to the public URL if our value is still
      // the current one, so a stale completion can't resurrect an old photo.
      if (cur[id] !== sent) return;
      cur[id] = url;
      writePhotos(cur);
    });
  }
}

/* Seed the local cache from the shared server store, once, on first mount.
   Server wins for ids not touched this session — so teammates' photos
   appear and cross-device removals propagate — while a just-set local
   photo is protected until its own mirror completes. */
let seeded = false;
function ensureSeeded() {
  if (seeded || typeof window === "undefined") return;
  seeded = true;
  if (!supabaseConfigured()) return; // legacy per-browser mode
  void fetchAllAvatars().then((serverMap) => {
    if (!serverMap) return; // fetch failed — keep the local cache intact
    const merged = { ...readPhotos() };
    for (const k of Object.keys(merged)) {
      // The server (reachable — the fetch succeeded) is the shared truth.
      // Evict any non-dirty cached photo it doesn't have: a teammate photo
      // removed on another device, OR a stale local-only data: url (a legacy
      // per-browser value or a write that never reached the server) — keeping
      // it would masquerade a local photo as the team's. Keys set THIS session
      // (dirty / mirror in flight) are protected, so a just-set photo is never
      // wiped. A photo set while Supabase was unreachable shows locally until
      // the next reload, then needs re-setting once online — honest degrade.
      if (!localDirty.has(k) && !(k in serverMap)) {
        delete merged[k];
      }
    }
    for (const [k, v] of Object.entries(serverMap)) {
      if (!localDirty.has(k)) merged[k] = v;
    }
    writePhotos(merged);
  });
}

function subscribe(cb: () => void) {
  if (typeof window === "undefined") return () => {};
  ensureSeeded();
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

export function useAvatarPhoto(id: string | undefined): string | undefined {
  return useSyncExternalStore(
    subscribe,
    () => (id ? getAvatarPhoto(id) : undefined),
    () => undefined,
  );
}

/** Downscale a user-picked file to a square JPEG data URL, centre-cropped
 *  to `size`×`size`. Returns `undefined` if the file isn't an image. */
export async function fileToAvatarDataUrl(
  file: File,
  size = 256,
): Promise<string | undefined> {
  if (!file.type.startsWith("image/")) return undefined;
  const bitmap = await createImageBitmap(file);
  const min = Math.min(bitmap.width, bitmap.height);
  const sx = (bitmap.width - min) / 2;
  const sy = (bitmap.height - min) / 2;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  ctx.drawImage(bitmap, sx, sy, min, min, 0, 0, size, size);
  bitmap.close?.();
  return canvas.toDataURL("image/jpeg", 0.85);
}
