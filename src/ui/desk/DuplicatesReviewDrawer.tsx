"use client";

/* DuplicatesReviewDrawer — the "Possible duplicates" review.
 *
 * Opened from the subtle "Possible duplicates (N)" chip in the Contacts header.
 * Lists the detected clusters (2–4 likely-same-person cards each, from
 * find_duplicate_contacts → buildDuplicateGroups). NOTHING is auto-merged — every
 * merge stays an explicit operator action (no-silent-link, 0062):
 *   • "Review & merge" opens the ContactMergeDrawer pre-loaded with the cluster
 *     (keeper pre-picked at the most-complete card, changeable there) for the
 *     preview + confirm.
 *   • "Not a match" on a card dismisses it stickily so the pair stops resurfacing.
 *
 * Read-only otherwise — the merge + preview live in the drawer this opens. */

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  cardMatchSignal,
  matchSignalLabel,
  type DuplicateGroup,
  type DismissedPair,
  type DupCard,
  type DuplicateSignal,
} from "@/lib/supabase/contactDedupRepo";

function confidenceBand(conf: number): { label: string; cls: string } {
  if (conf >= 0.9) return { label: "Very likely", cls: "bg-emerald-50 border-emerald-200 text-emerald-700" };
  if (conf >= 0.7) return { label: "Likely", cls: "bg-amber-50 border-amber-200 text-amber-700" };
  return { label: "Possible", cls: "bg-gray-50 border-gray-200 text-gray-500" };
}

/* Header hint. A cluster can mix a strong identity edge with a weak name-only
   edge — so when both are present, say so ("shared email + name") rather than
   letting the strongest edge speak for the whole group. */
function signalHint(signals: DuplicateSignal[]): string {
  const id = signals.includes("email+phone") ? "shared email + phone"
    : signals.includes("email") ? "shared email"
    : signals.includes("phone") ? "shared phone" : null;
  const hasName = signals.includes("name");
  if (id && hasName) return `${id} + name`;
  if (id) return id;
  return "same name";
}

function subtitle(c: DupCard): string {
  return [c.company, c.email || c.phone || c.whatsapp].filter(Boolean).join(" · ") || "—";
}

/* Compact "when dismissed" label (client-only — the drawer renders via a portal
   after mount, so a local clock is safe). */
function relTime(iso: string | null): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d ago`;
  const w = Math.round(d / 7);
  return `${w}w ago`;
}

export function DuplicatesReviewDrawer({
  groups,
  loading,
  onClose,
  onReview,
  onDismissCard,
  dismissed,
  dismissedLoading,
  onRestore,
}: {
  groups: DuplicateGroup[];
  loading: boolean;
  onClose: () => void;
  /** Open the merge drawer pre-loaded with this cluster. */
  onReview: (group: DuplicateGroup) => void;
  /** Mark one card in a cluster "Not a match" — dismisses the pair(s) stickily. */
  onDismissCard: (group: DuplicateGroup, card: DupCard) => void;
  /** Pairs previously marked "Not a match" — restorable here so a misclick isn't
   *  a permanent, team-wide suppression. */
  dismissed: DismissedPair[];
  dismissedLoading: boolean;
  /** Restore a dismissed pair — it becomes eligible to resurface in detection. */
  onRestore: (pair: DismissedPair) => void;
}) {
  /* The dismissed list is secondary — collapsed by default, but auto-opened when
     there are no live duplicates (the operator opened the drawer to undo a mistaken
     dismissal, so show it without an extra click). */
  const [showDismissed, setShowDismissed] = useState(false);
  useEffect(() => {
    if (!loading && groups.length === 0 && dismissed.length > 0) setShowDismissed(true);
  }, [loading, groups.length, dismissed.length]);

  const body = (
    <div className="fixed inset-0 z-[55] flex justify-end" role="dialog" aria-modal="true">
      <button type="button" aria-label="Close" className="absolute inset-0 bg-black/20" onClick={onClose} />
      <div className="relative w-[440px] max-w-full h-full bg-white border-l border-gray-200 shadow-xl flex flex-col animate-[slideIn_.18s_ease-out]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 h-12 border-b border-gray-200 shrink-0">
          <div className="flex items-center gap-2">
            <div className="text-[13px] font-semibold text-gray-800">Possible duplicates</div>
            {!loading && groups.length > 0 && (
              <span className="text-[11px] text-gray-400">{groups.length}</span>
            )}
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 inline-flex items-center justify-center rounded-md text-gray-400 hover:bg-gray-50 hover:text-gray-600"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
          <p className="text-[12px] text-gray-600 leading-relaxed">
            Cards that look like the <span className="font-medium text-gray-800">same person</span> — matched on a
            shared email, phone or a very close name. Nothing is merged automatically; review each one and combine
            only the real duplicates.
          </p>

          {loading ? (
            <div className="space-y-2" aria-busy="true">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="rounded-lg border border-gray-100 p-3 animate-pulse space-y-2">
                  <div className="h-3 w-1/3 rounded bg-gray-100" />
                  <div className="h-3 w-2/3 rounded bg-gray-100" />
                </div>
              ))}
            </div>
          ) : groups.length === 0 ? (
            <div className="rounded-lg border border-dashed border-gray-200 px-3 py-8 text-center text-[12px] text-gray-400">
              No possible duplicates found — your contacts look clean.
            </div>
          ) : (
            groups.map((g) => {
              const band = confidenceBand(g.confidence);
              return (
                <div key={g.key} className="rounded-lg border border-gray-200 overflow-hidden">
                  <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-gray-50 border-b border-gray-200">
                    <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${band.cls}`}>
                      {band.label}
                    </span>
                    <span className="text-[10px] text-gray-400">{signalHint(g.signals)}</span>
                  </div>
                  <div className="px-3 py-2 space-y-1.5">
                    {g.cards.map((c) => {
                      const isKeeper = c.uuid === g.keeperUuid;
                      const match = isKeeper ? null : cardMatchSignal(g, c.uuid);
                      const nameOnly = match?.signal === "name";
                      return (
                        <div key={c.uuid} className="flex items-center gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="text-[12px] font-medium text-gray-800 truncate">
                              {c.name}
                              {c.vip && <span className="ml-1 text-[9px] text-amber-500">★</span>}
                            </div>
                            <div className="text-[10px] text-gray-400 truncate">{subtitle(c)}</div>
                          </div>
                          {isKeeper ? (
                            <span className="px-1.5 py-0.5 text-[9px] rounded border border-emerald-200 bg-emerald-50 text-emerald-600 font-medium shrink-0">
                              keeper
                            </span>
                          ) : match ? (
                            <span
                              className={`px-1.5 py-0.5 text-[9px] rounded border font-medium shrink-0 ${
                                nameOnly
                                  ? "border-amber-200 bg-amber-50 text-amber-600"
                                  : "border-blue-200 bg-blue-50 text-blue-600"
                              }`}
                              title={nameOnly ? "Matched on name only — check this one carefully" : "Matched on an exact shared contact detail"}
                            >
                              {matchSignalLabel(match)}
                            </span>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => onDismissCard(g, c)}
                            className="px-2 py-0.5 text-[10px] rounded-md border border-gray-200 text-gray-400 hover:bg-red-50 hover:text-red-600 hover:border-red-200 font-medium shrink-0"
                            title="This card isn't the same person"
                          >
                            Not a match
                          </button>
                        </div>
                      );
                    })}
                    {g.truncatedBy > 0 && (
                      <div className="text-[10px] text-gray-400 italic">
                        +{g.truncatedBy} more possible match{g.truncatedBy === 1 ? "" : "es"} — merge these first
                      </div>
                    )}
                  </div>
                  <div className="px-3 py-2 border-t border-gray-100 flex justify-end">
                    <button
                      type="button"
                      onClick={() => onReview(g)}
                      className="px-3 py-1.5 text-[12px] rounded-md bg-gray-900 hover:bg-black text-white font-semibold"
                    >
                      Review &amp; merge →
                    </button>
                  </div>
                </div>
              );
            })
          )}

          {/* ── Dismissed (restore a wrongly "not a match"d pair) ──────────── */}
          {dismissed.length > 0 && (
            <div className="pt-1 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setShowDismissed((s) => !s)}
                className="w-full flex items-center justify-between gap-2 px-1 pt-2 pb-1 text-[11px] text-gray-500 hover:text-gray-700"
                aria-expanded={showDismissed}
              >
                <span className="inline-flex items-center gap-1.5">
                  <span className={`text-[9px] text-gray-400 transition-transform ${showDismissed ? "rotate-90" : ""}`}>▶</span>
                  Dismissed matches
                  <span className="text-gray-400">({dismissed.length})</span>
                </span>
                <span className="text-[10px] text-gray-400">{showDismissed ? "hide" : "show"}</span>
              </button>

              {showDismissed && (
                <div className="space-y-2 pt-1">
                  <p className="text-[11px] text-gray-400 leading-relaxed px-1">
                    Pairs you marked “not a match”. Restore one to let it show up as a possible duplicate again.
                  </p>
                  {dismissedLoading ? (
                    <div className="text-[11px] text-gray-400 px-1 py-2">Loading…</div>
                  ) : (
                    dismissed.map((p) => (
                      <div key={`${p.a.uuid}|${p.b.uuid}`} className="rounded-lg border border-gray-200 overflow-hidden">
                        <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-gray-50 border-b border-gray-200">
                          <span className="text-[10px] text-gray-400">dismissed {relTime(p.dismissedAt)}</span>
                          <span className="text-[10px] text-gray-400">was: {signalHint([p.signal])}</span>
                        </div>
                        <div className="px-3 py-2 space-y-1">
                          {[p.a, p.b].map((c) => (
                            <div key={c.uuid} className="min-w-0">
                              <div className="text-[12px] font-medium text-gray-700 truncate">
                                {c.name}
                                {c.vip && <span className="ml-1 text-[9px] text-amber-500">★</span>}
                              </div>
                              <div className="text-[10px] text-gray-400 truncate">{subtitle(c)}</div>
                            </div>
                          ))}
                        </div>
                        <div className="px-3 py-2 border-t border-gray-100 flex justify-end">
                          <button
                            type="button"
                            onClick={() => onRestore(p)}
                            className="px-3 py-1 text-[11px] rounded-md border border-gray-200 text-gray-600 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 font-medium"
                            title="Let this pair show up as a possible duplicate again"
                          >
                            Restore
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <style>{`@keyframes slideIn { from { transform: translateX(16px); opacity: .4 } to { transform: translateX(0); opacity: 1 } }`}</style>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(body, document.body);
}
