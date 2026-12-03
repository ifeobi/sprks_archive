/* Escape a value for safe interpolation into an HTML string. Escapes all five
   significant entities (& < > " '), so a value can be dropped into element text
   OR a double/single-quoted attribute without breaking out. Used by the
   appointment stone-list print view, which builds a document.write string from
   fields that can carry imported content (agenda from an inbound WhatsApp/email
   body, contact fields from self-book requests). */
export function escapeHtml(v: unknown): string {
  return String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string),
  );
}
