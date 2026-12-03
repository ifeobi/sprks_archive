"use client";

/* ═══ LangTag — the honest LANGUAGE badge ═══════════════════════════

   A language is not a country. English is spoken in dozens of places;
   drawing it as the Union Jack (🇬🇧) told operators a Turkish client
   who simply typed "Yes please" was British. So every LANGUAGE badge in
   the inbox is a neutral ISO code — "EN", "DE" — with the full name on
   hover, never a flag.

   Nationality flags (`contact.flag`) are a different thing and stay as
   flags — those really do mean "this person is in country X".

   Two tones so the tag reads on both a light inbound bubble and a solid
   (dark) outbound bubble — SPRKS inverts grays via CSS vars, but the
   solid bubble is a fixed accent color, so it needs the translucent-white
   variant passed explicitly (`light`). */

import { langLabel } from "@/lib/lang/userLanguages";

export function LangTag({
  lang,
  light = false,
  className = "",
}: {
  lang: string | null | undefined;
  /** On a solid (dark accent) bubble — use translucent-white instead of gray. */
  light?: boolean;
  className?: string;
}) {
  if (!lang) return null;
  const tone = light
    ? "text-[rgba(255,255,255,0.75)] border-[rgba(255,255,255,0.35)]"
    : "text-gray-500 border-gray-200";
  return (
    <span
      title={langLabel(lang)}
      className={`inline-flex items-center text-[9px] font-bold tracking-wide uppercase border rounded px-1 leading-none py-[1px] ${tone} ${className}`}
    >
      {lang.toUpperCase()}
    </span>
  );
}

/* Several languages at once — the "they write in EN and DE" case. Dedupes
   (case-insensitively), preserves the order it's given (callers pass
   newest-first), and renders nothing when the set is empty. */
export function LangTags({
  langs,
  light = false,
  className = "",
}: {
  langs: readonly (string | null | undefined)[];
  light?: boolean;
  className?: string;
}) {
  const seen = new Set<string>();
  const uniq: string[] = [];
  for (const l of langs) {
    if (!l) continue;
    const key = l.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    uniq.push(l);
  }
  if (uniq.length === 0) return null;
  return (
    <span className={`inline-flex items-center gap-1 ${className}`}>
      {uniq.map((l) => (
        <LangTag key={l} lang={l} light={light} />
      ))}
    </span>
  );
}
