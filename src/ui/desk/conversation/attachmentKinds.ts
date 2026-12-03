import type { Attachment } from "@/data/conversations";
import { attKind } from "@/ui/desk/conversation/AttachmentCard";

/* ═══ attachmentKinds — shared "what can we show inline" classifiers ═══
   One source of truth for text-like and office-like detection, used by BOTH the
   full-screen viewer (AttachmentViewer) and the in-feed inline expansion
   (AttachmentChips) so a file previews the same way in place as it does big. */

function extOf(att: Attachment): string {
  const a = att as Attachment & { filename?: string };
  const name = (a.fileName ?? a.filename ?? "").toLowerCase();
  return name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
}

/* Plain-text-ish files we can show inline (read-only). */
const TEXT_EXTS = new Set([
  "txt", "md", "markdown", "log", "csv", "tsv", "json", "xml", "yml", "yaml",
  "ini", "conf", "cfg", "env", "rtf", "srt", "vtt", "sql", "html", "htm", "css",
  "js", "ts", "tsx", "jsx", "py", "sh", "rb", "go", "rs", "java", "c", "h", "cpp",
]);
export function isTextLike(att: Attachment): boolean {
  const a = att as Attachment & { mimeType?: string };
  const mime = (a.mimeType ?? "").toLowerCase();
  if (mime.startsWith("text/") || mime === "application/json" || mime === "application/xml") return true;
  return TEXT_EXTS.has(extOf(att));
}

/* Office documents (Word / Excel / PowerPoint + legacy/ODF). The modern OOXML
   ones (docx/xlsx/pptx) render inline client-side; legacy binary + ODF get the
   OfficeView's honest Download fallback. */
const OFFICE_EXTS = new Set(["doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp"]);
const OFFICE_MIMES = new Set([
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.oasis.opendocument.presentation",
]);
export function isOfficeLike(att: Attachment): boolean {
  const a = att as Attachment & { mimeType?: string };
  const mime = (a.mimeType ?? "").toLowerCase();
  if (OFFICE_MIMES.has(mime)) return true;
  return OFFICE_EXTS.has(extOf(att));
}

/* What (if anything) a chip should open INLINE in the feed on tap, instead of
   only in the full-screen viewer. Images/videos never reach here — they render
   as pictures via MediaMosaic. `null` → not inline-expandable (a plain "other"
   file, or a no-bytes stub); tap those still opens the full-screen viewer. */
export type InlineExpandKind = "model" | "pdf" | "office" | "text";
export function inlineExpandKind(att: Attachment): InlineExpandKind | null {
  const k = attKind(att);
  if (k === "model") return "model";
  if (k === "pdf") return "pdf";
  if (k === "image" || k === "video" || k === "audio") return null;
  if (isOfficeLike(att)) return "office";
  if (isTextLike(att)) return "text";
  return null;
}
