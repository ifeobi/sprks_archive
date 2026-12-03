/* ═══ FILING NOISE — what should NOT shout in the "Needs filing" tray ═════════
   The tray's job is files that genuinely need filing to a client + piece. Most
   inbound attachments aren't that: WhatsApp stickers + voice notes are
   conversational (they live in the chat), and email logistics/junk (couriers,
   file-transfer notices, e-invoice XML, calendar/exe) is never a design file.

   This module decides, PURELY, whether one tray item is such noise — so the tray
   can HIDE it (never delete; it always stays in its conversation) and surface a
   small "Filtered out" view to recover anything mis-hidden.

   CONSERVATIVE BY DESIGN (locked 2026-06-25 after a Codex spar): we hide only
   high-confidence non-fileable classes. Notably we KEEP videos visible — in this
   trade a WhatsApp video is often real commercial media (a 360 spin, a piece
   clip, a progress video), so blanket-hiding them would bury real filing work.
   Images + PDFs + 3D/CAD also stay. Refine against measured tray noise later.

   It REUSES the casting auto-filer's own classifier for the email side rather
   than forking a second rulebook (src/lib/fileSource/castingFiler.ts). */

import type { InboundFileItem } from "@/data/filing";
import { classifyCastingAttachment } from "@/lib/fileSource/castingFiler";

export type TrayNoise = {
  /** True = this item is noise and should be hidden from the active tray. */
  hidden: boolean;
  /** Plain-English why, shown on the "Filtered out" row. Null when visible. */
  reason: string | null;
};

const VISIBLE: TrayNoise = { hidden: false, reason: null };

/** Audio extensions that are voice notes / sound — never a file-to-a-piece asset. */
const AUDIO_EXT = new Set(["opus", "ogg", "oga", "m4a", "mp3", "wav", "aac", "amr"]);
/** Data/markup files that are never a jewelry design file (e-invoice XML & co).
    Kept deliberately tight — a .pdf could be a GIA cert, a .txt could be notes,
    so those stay visible; only unambiguous machine-data formats hide here. */
const NON_DESIGN_EXT = new Set(["xml", "json", "eml"]);

function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 || dot === name.length - 1 ? "" : name.slice(dot + 1).toLowerCase();
}

/** PURE: same item → same verdict. No localStorage, no DOM — unit-testable. */
export function classifyTrayNoise(item: InboundFileItem): TrayNoise {
  const f = item.file;
  const mime = (f.mimeType ?? "").toLowerCase();
  const name = (f.filename ?? "").toLowerCase();
  const ext = extOf(name);
  const channel = item.source.channel;

  // 1) Voice notes / audio → conversational, belongs in the chat thread.
  if (f.type === "audio" || mime.startsWith("audio/") || AUDIO_EXT.has(ext)) {
    return { hidden: true, reason: "Voice note — plays in the conversation" };
  }

  // 2) WhatsApp stickers → reactions, never a design file. The messaging layer
  //    NAMES a sticker unambiguously, so the NAME is the high-confidence signal —
  //    NOT size: the live worker writes the literal "sticker.webp" (sprks-worker
  //    whatsapp/parser.ts) while a real photo becomes "image.jpg", and a WhatsApp
  //    chat-export ZIP names stickers "STK-YYYYMMDD-WAxxxx.webp" (real photos
  //    "IMG-…"). We DROPPED a size-only "small webp = sticker" branch on
  //    2026-06-25: a genuine low-res / forwarded / screenshotted reference photo
  //    under 200 KB is a real file, and hiding it buries filing work. (Kept to
  //    WhatsApp + webp so a genuine .webp reference photo on email is never swept up.)
  const isWebp = mime === "image/webp" || ext === "webp";
  const looksLikeSticker = /sticker/.test(name) || /^stk-\d/.test(name);
  if (channel === "whatsapp" && isWebp && looksLikeSticker) {
    return { hidden: true, reason: "WhatsApp sticker" };
  }

  // 3) Machine-data files (e-invoice XML, JSON, raw email) → never a design file.
  if (NON_DESIGN_EXT.has(ext)) {
    return { hidden: true, reason: "Accounting / data file — not a design file" };
  }

  // 4) Email logistics / junk → reuse the casting filer's high-confidence "skip"
  //    (couriers, file-transfer notices, junk file types). Only its skip hides;
  //    a "tray"/"file" verdict stays visible. Phone-handle (WhatsApp) senders have
  //    no email domain, so the courier/billing rules never false-fire on them.
  const verdict = classifyCastingAttachment(
    { handle: item.senderHandle, name: item.senderName },
    { filename: f.filename, mimeType: f.mimeType, sizeBytes: f.sizeBytes },
  );
  if (verdict.decision === "skip") {
    return { hidden: true, reason: verdict.reasons[0] ?? "Not a design file" };
  }

  return VISIBLE;
}
