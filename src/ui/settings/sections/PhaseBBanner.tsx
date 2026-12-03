"use client";

/* PhaseBBanner — one shared "this section is staged, not live" banner.
 *
 * Used across the ~14 cog-drawer sections that present a clickable UI
 * (tables, Edit buttons, Add rows) without a real backend behind them.
 * Without a visible banner the operator can spend minutes editing rows
 * that toast away on click. With the banner the disclosure is
 * immediate.
 *
 * Pass `reason` for a one-line explanation of what's stubbed (the
 * Edit buttons toast / the table is informational / etc). Keep it
 * short — operators scan, they don't read paragraphs.
 */

export function PhaseBBanner({ reason }: { reason: string }) {
  return (
    <div className="mb-3 border border-amber-200 bg-amber-50 rounded px-3 py-2 text-[11px] text-amber-900 leading-relaxed">
      <strong>Not yet wired.</strong> {reason}
    </div>
  );
}
