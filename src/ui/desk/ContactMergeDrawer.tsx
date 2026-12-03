"use client";

/* ContactMergeDrawer — fold N cards for the SAME person into one.
 *
 * Opened two ways:
 *   • from a contact's Profile tab ("Merge duplicate…") — search to pick the
 *     duplicate(s), choose which card SURVIVES, preview, confirm.
 *   • from the "Possible duplicates" review — pre-loaded with a detected cluster
 *     (`initialOthers`), keeper pre-picked at the most-complete card.
 *
 * The keeper sits on top; the cards being folded in stack below, each with a
 * "Not a match" escape. On confirm one loser calls merge_contacts (0158); two or
 * more call merge_contacts_many (0162) — one atomic, all-or-nothing transaction.
 * Every reference to each loser re-points to the keeper, their distinct
 * email/phone/whatsapp/tags are absorbed, and they're archived with a full audit
 * trail.
 *
 * Honesty: the merge is NOT auto-reversible in v1, so the confirm copy says so
 * plainly — no false "undo" promise. Only contacts already synced to the backend
 * (they carry a uuid) can merge; a not-yet-synced card disables the action with
 * an explanation rather than failing silently. */

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ContactPicker } from "@/ui/shared/ContactPicker";
import { EntityBadge } from "@/ui/Shared";
import {
  mergeContacts,
  mergeContactsMany,
  countMergeImpactMany,
  previewMergeContacts,
  type MergeImpact,
  type MergedPreview,
} from "@/lib/supabase/contactMergeRepo";
import { supabaseConfigured } from "@/lib/supabase/client";

/* The fields the drawer reads off a contact. The store's contact is a wide
   `any` record (LegacyContact); we narrow to what we render. */
export type MergeContact = {
  id: number;
  uuid?: string;
  name: string;
  co?: string;
  city?: string;
  flag?: string;
  role?: string;
  roleDetail?: string;
  email?: string;
  phone?: string;
  whatsapp?: string;
  ents?: string[];
  vip?: boolean;
  archived?: boolean;
};

/* MergedPreview (the surviving-card view-model) is now defined in
   contactMergeRepo alongside the server dry-run that produces it — see
   previewMergeContacts. The local computePreview below is a best-effort FALLBACK
   only, used when a card isn't synced yet (no uuid) so the server can't be asked
   — and such a card can't be merged anyway. */

const firstName = (n: string) => (n || "").trim().split(/\s+/)[0] || n;
const cardKey = (c: MergeContact) => c.uuid ?? String(c.id);
const nz = (s?: string) => (s && s.trim() ? s.trim() : undefined);

/* Completeness — drives the keeper pre-pick + the "most complete" default. */
function completeness(c: MergeContact): number {
  let n = 0;
  for (const v of [c.name, c.co, c.city, c.role || c.roleDetail, c.email, c.phone, c.whatsapp]) {
    if (nz(v)) n++;
  }
  n += (c.ents?.length ?? 0);
  if (c.vip) n += 1;
  if (c.uuid) n += 1;
  return n;
}

/* FALLBACK preview — used only when the server dry-run can't be asked (a card
   isn't synced yet, so has no uuid; such a card can't be merged either). It
   approximates merge_contacts' field rules but, unlike the server twin, can't see
   each card's stored additionalEmails / additionalPhones, so it UNDER-counts the
   "also kept" extras. The synced path uses previewMergeContacts (server truth). */
function computePreview(winner: MergeContact, losers: MergeContact[]): MergedPreview {
  const all = [winner, ...losers];
  const pick = (get: (c: MergeContact) => string | undefined) =>
    all.map(get).map(nz).find(Boolean);

  const email = pick((c) => c.email);
  const phone = pick((c) => c.phone);
  const whatsapp = pick((c) => c.whatsapp);

  const distinct = (vals: Array<string | undefined>, exclude: Array<string | undefined>) => {
    const ex = new Set(exclude.map(nz).filter(Boolean) as string[]);
    const out: string[] = [];
    for (const v of vals.map(nz)) {
      if (v && !ex.has(v) && !out.includes(v)) out.push(v);
    }
    return out;
  };

  return {
    name: winner.name,
    co: pick((c) => c.co),
    city: pick((c) => c.city),
    flag: pick((c) => c.flag),
    role: pick((c) => c.roleDetail || c.role),
    email,
    phone,
    whatsapp,
    ents: Array.from(new Set(all.flatMap((c) => c.ents ?? []))),
    // every other email is kept as an extra; phones + whatsapps pool together
    extraEmails: distinct(all.map((c) => c.email), [email]),
    extraPhones: distinct([...all.map((c) => c.phone), ...all.map((c) => c.whatsapp)], [phone, whatsapp]),
  };
}

function Field({ label, value, muted }: { label: string; value?: string | null; muted?: boolean }) {
  return (
    <div className="flex justify-between gap-3 py-1 text-[12px]">
      <span className="text-gray-500 shrink-0">{label}</span>
      <span className={`font-medium text-right ${muted ? "text-gray-400" : "text-gray-800"}`}>
        {value && String(value).trim() ? value : "—"}
      </span>
    </div>
  );
}

export function ContactMergeDrawer({
  primary,
  contacts,
  onClose,
  onMerged,
  initialOther,
  initialOthers,
  onNotAMatch,
  allowAdd = true,
  cardSignals,
}: {
  primary: MergeContact;
  contacts: MergeContact[];
  onClose: () => void;
  /** Fired after a successful merge with the surviving contact's legacy id, a
      one-line summary, and its uuid (the reliable key — a uuid-only survivor has
      no positive legacy id), so the parent can re-select it + toast. */
  onMerged: (winnerId: number, summary: string, winnerUuid?: string) => void;
  /** Open pre-pointed at ONE duplicate (legacy single-merge entry). */
  initialOther?: MergeContact | null;
  /** Open pre-loaded with a detected CLUSTER of duplicates (2–3 cards) — from the
      "Possible duplicates" review. Takes precedence over initialOther. */
  initialOthers?: MergeContact[] | null;
  /** Fired when the operator marks one folded-in card "Not a match" — the dedup
      review uses it to record a sticky dismissal so the pair stops resurfacing.
      Absent (the profile search flow) → the card is just removed locally. */
  onNotAMatch?: (loser: MergeContact) => void;
  /** Allow searching for MORE duplicates to fold in (up to 4 cards total). The
      profile flow sets this; the dedup review can leave the cluster fixed. */
  allowAdd?: boolean;
  /** Per-card "why it matched" chips (keyed by uuid) — from the dedup review, so a
      name-only fold-in is visually distinct from an exact-identity one before an
      irreversible merge. Absent in the profile search flow. */
  cardSignals?: Record<string, { label: string; nameOnly: boolean }>;
}) {
  const [pickerValue, setPickerValue] = useState("");
  /* Every card in play: the primary plus any pre-loaded / searched duplicates. */
  const [cards, setCards] = useState<MergeContact[]>(() => {
    if (initialOthers && initialOthers.length) return [primary, ...initialOthers];
    if (initialOther) return [primary, initialOther];
    return [primary];
  });
  /* Which card survives (by cardKey). On the dedup-review path the parent passes
     the server-chosen keeper (most-complete by the server's score) as `primary`,
     so trust it rather than re-deriving with a slightly different heuristic. In
     the profile flow, default to the most complete of the cards in play. */
  const [winnerKey, setWinnerKey] = useState<string>(() => {
    if (initialOthers?.length) return cardKey(primary);
    const start = initialOther ? [primary, initialOther] : [primary];
    return cardKey([...start].sort((a, b) => completeness(b) - completeness(a))[0]);
  });
  const [impact, setImpact] = useState<MergeImpact | null>(null);
  /* True when the history count couldn't be fetched — shown honestly rather than
     as "no history" (which would mislead before an irreversible merge). */
  const [impactError, setImpactError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const winner = cards.find((c) => cardKey(c) === winnerKey) ?? cards[0];
  const losers = useMemo(
    () => cards.filter((c) => cardKey(c) !== cardKey(winner)),
    [cards, winner],
  );

  /* Count how much history the losers bring whenever the set or keeper changes. */
  useEffect(() => {
    const withUuid = losers.filter((l) => l.uuid) as Array<MergeContact & { uuid: string }>;
    if (withUuid.length === 0) {
      setImpact(null);
      setImpactError(false);
      return;
    }
    let live = true;
    setImpact(null);
    setImpactError(false);
    countMergeImpactMany(
      // a uuid-only card carries the synthetic id 0 — guard >0 so the count never
      // queries contact_legacy_id = 0 (which would match unrelated legacy-less rows).
      withUuid.map((l) => ({ uuid: l.uuid, legacyId: typeof l.id === "number" && l.id > 0 ? l.id : null })),
    )
      .then((i) => { if (live) setImpact(i); })
      .catch(() => { if (live) setImpactError(true); });
    return () => { live = false; };
  }, [losers]);

  /* Surviving-card preview. The SERVER dry-run (previewMergeContacts → 0175) is the
     source of truth: it shares merge_contacts' STEP-2 absorb rules, so it shows
     EXACTLY what the merge keeps — including each card's stored extra emails/phones
     that the local approximation can't see. We fall back to computePreview only when
     a card isn't synced (no uuid → can't be asked, and can't be merged either). */
  const localPreview = useMemo(
    () => (winner && losers.length ? computePreview(winner, losers) : null),
    [winner, losers],
  );
  /* The synced winner+loser uuids the server can be asked about (null = fall back). */
  const syncedUuids = useMemo(() => {
    if (!winner?.uuid || losers.length === 0 || !losers.every((l) => l.uuid)) return null;
    return { winner: winner.uuid, losers: losers.map((l) => l.uuid!) as string[] };
  }, [winner, losers]);
  const previewKey = syncedUuids ? [syncedUuids.winner, ...syncedUuids.losers].join("|") : null;
  /* Keyed to the exact card-set it was computed for — so a stale server preview is
     never shown for a different keeper/cluster before an irreversible merge. */
  /* Server dry-run state, keyed to the card-set it was computed for + a status, so the
     operator never confirms an irreversible merge while still looking at the local
     approximation as if it were the exact result. Resetting per key change means a
     stale or late-resolving projection can never linger for the wrong cards. */
  const [server, setServer] = useState<
    { key: string; status: "loading" | "ready" | "error"; data: MergedPreview | null } | null
  >(null);
  useEffect(() => {
    if (!syncedUuids || !previewKey || !supabaseConfigured()) {
      setServer(null);
      return;
    }
    setServer({ key: previewKey, status: "loading", data: null });
    let live = true;
    previewMergeContacts(syncedUuids.winner, syncedUuids.losers)
      .then((d) => { if (live) setServer({ key: previewKey, status: "ready", data: d }); })
      .catch(() => { if (live) setServer({ key: previewKey, status: "error", data: null }); });
    return () => { live = false; };
  }, [syncedUuids, previewKey]);
  /* Only trust server state computed for the CURRENT card-set. */
  const serverState = server && server.key === previewKey ? server : null;
  const serverPreview = serverState?.status === "ready" ? serverState.data : null;
  const preview = serverPreview ?? localPreview;
  /* For a mergeable, backend-connected set we REQUIRE the exact server projection
     before allowing the merge: hold confirm while it loads; if it fails, fall back to
     the (safe, under-counting — never hides a loss) local estimate but say so plainly. */
  const needsServerPreview = !!syncedUuids && supabaseConfigured();
  const previewLoading = needsServerPreview && (!serverState || serverState.status === "loading");
  const previewEstimate = needsServerPreview && serverState?.status === "error";

  /* Candidate list for the picker — everyone except cards already in play and
     archived rows. */
  const pickable = useMemo(() => {
    const inPlay = new Set(cards.map((c) => cardKey(c)));
    return contacts.filter((c) => !inPlay.has(cardKey(c)) && c.id !== primary.id && !c.archived);
  }, [contacts, cards, primary.id]);

  const allSynced = !!winner?.uuid && losers.every((l) => !!l.uuid);
  const movingTotal = impact ? impact.conversations + impact.inquiries + impact.documents : null;
  const canAddMore = allowAdd && cards.length < 4;
  const inReview = losers.length > 0;

  const addCard = (c: MergeContact) => {
    setCards((cur) => (cur.some((x) => cardKey(x) === cardKey(c)) ? cur : [...cur, c]));
  };
  const removeCard = (c: MergeContact) => {
    setCards((cur) => cur.filter((x) => cardKey(x) !== cardKey(c)));
    onNotAMatch?.(c);
    setError(null);
  };

  const handleConfirm = async () => {
    // Hold the merge until the exact server projection is in (or has fallen back to the
    // labelled estimate) — never merge mid-load against the local approximation.
    if (!winner?.uuid || losers.length === 0 || !allSynced || busy || previewLoading) return;
    setBusy(true);
    setError(null);
    try {
      const loserUuids = losers.map((l) => l.uuid!) as string[];
      const res =
        loserUuids.length === 1
          ? await mergeContacts(winner.uuid, loserUuids[0])
          : await mergeContactsMany(winner.uuid, loserUuids);
      const n = loserUuids.length;
      const who = n === 1 ? firstName(losers[0].name) : `${n} cards`;
      onMerged(
        winner.id,
        `Merged ${who} into ${firstName(winner.name)} — ${res.moved} record${res.moved === 1 ? "" : "s"} moved`,
        winner.uuid,
      );
    } catch (e) {
      const raw = e instanceof Error ? e.message : "";
      // merge_contacts rejects folding a team-visible card into a private survivor
      // — translate that raw guard message into plain guided copy.
      setError(
        raw.includes("team-visible")
          ? "One of the cards you're folding in is shared with the team, but the card you're keeping is private. Keep the team-visible card instead (tap it above), then merge."
          : raw || "Merge failed — nothing was changed.",
      );
      setBusy(false);
    }
  };

  const body = (
    <div className="fixed inset-0 z-[60] flex justify-end" role="dialog" aria-modal="true">
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Close"
        className="absolute inset-0 bg-black/20"
        onClick={onClose}
      />
      {/* 440px right drawer */}
      <div className="relative w-[440px] max-w-full h-full bg-white border-l border-gray-200 shadow-xl flex flex-col animate-[slideIn_.18s_ease-out]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 h-12 border-b border-gray-200 shrink-0">
          <div className="text-[13px] font-semibold text-gray-800">Merge duplicate contacts</div>
          <button
            onClick={onClose}
            className="w-7 h-7 inline-flex items-center justify-center rounded-md text-gray-400 hover:bg-gray-50 hover:text-gray-600"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {!inReview ? (
            /* Step 1 — pick the first duplicate */
            <>
              <p className="text-[12px] text-gray-600 leading-relaxed">
                Combine cards for the <span className="font-medium text-gray-800">same person</span> into one —
                all history (conversations, inquiries, documents and more) moves onto the card you keep, and the
                duplicates are archived.
              </p>
              <div>
                <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
                  Find a duplicate of {firstName(primary.name)}
                </div>
                <ContactPicker
                  value={pickerValue}
                  onChange={setPickerValue}
                  placeholder="Search contacts by name…"
                  allowQuickAdd={false}
                  onPick={(c) => {
                    const hit = pickable.find((p) => String(p.id) === String(c.id));
                    if (hit) { addCard(hit); setWinnerKey(cardKey(primary)); setPickerValue(""); }
                  }}
                />
                <p className="mt-2 text-[11px] text-gray-400">
                  Pick the other card that's really {firstName(primary.name)}. You choose which one survives next.
                </p>
              </div>
            </>
          ) : (
            <>
              {/* Step 2 — keeper on top, the cards being folded in below */}
              <div>
                <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
                  Card you keep
                </div>
                <button
                  type="button"
                  className="w-full text-left rounded-lg border border-emerald-400 bg-emerald-50/60 ring-1 ring-emerald-300 p-2.5"
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[9px] font-bold uppercase tracking-wider text-emerald-600">✓ Keep</span>
                    {winner.vip && <span className="text-[9px] text-amber-500">★ VIP</span>}
                  </div>
                  <div className="text-[12px] font-semibold text-gray-800 truncate">{winner.name}</div>
                  <div className="text-[11px] text-gray-500 truncate">{winner.co || "—"}</div>
                  <div className="text-[10px] text-gray-400 truncate mt-0.5">{winner.email || winner.phone || ""}</div>
                </button>
              </div>

              <div>
                <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
                  Folding in — {losers.length} card{losers.length === 1 ? "" : "s"}
                </div>
                <div className="space-y-1.5">
                  {losers.map((c) => (
                    <div
                      key={cardKey(c)}
                      className="flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50/40 p-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[12px] font-medium text-gray-700 truncate">{c.name}</div>
                        <div className="text-[10px] text-gray-400 truncate">
                          {[c.co, c.email || c.phone].filter(Boolean).join(" · ") || "—"}
                        </div>
                        {cardSignals?.[cardKey(c)] && (
                          <span
                            className={`inline-block mt-0.5 px-1.5 py-0.5 text-[9px] rounded border font-medium ${
                              cardSignals[cardKey(c)].nameOnly
                                ? "border-amber-200 bg-amber-50 text-amber-600"
                                : "border-blue-200 bg-blue-50 text-blue-600"
                            }`}
                            title={cardSignals[cardKey(c)].nameOnly ? "Matched on name only — check this one carefully" : "Matched on an exact shared contact detail"}
                          >
                            {cardSignals[cardKey(c)].label}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setWinnerKey(cardKey(c))}
                        className="px-2 py-1 text-[10px] rounded-md border border-gray-200 text-gray-500 hover:bg-white hover:text-gray-700 font-medium shrink-0"
                        title="Keep this card instead"
                      >
                        Keep this
                      </button>
                      <button
                        type="button"
                        onClick={() => removeCard(c)}
                        className="px-2 py-1 text-[10px] rounded-md border border-gray-200 text-gray-400 hover:bg-red-50 hover:text-red-600 hover:border-red-200 font-medium shrink-0"
                        title="These aren't the same person"
                      >
                        Not a match
                      </button>
                    </div>
                  ))}
                </div>
                {canAddMore && (
                  <div className="mt-2">
                    <ContactPicker
                      value={pickerValue}
                      onChange={setPickerValue}
                      placeholder="+ Add another duplicate…"
                      allowQuickAdd={false}
                      onPick={(c) => {
                        const hit = pickable.find((p) => String(p.id) === String(c.id));
                        if (hit) { addCard(hit); setPickerValue(""); }
                      }}
                    />
                  </div>
                )}
              </div>

              {/* Final merged card preview. While the exact server projection loads we
                  hold off (and the merge is held below) rather than show the local
                  approximation as if it were the result; on a server error we fall back
                  to that approximation but label it honestly as an estimate. */}
              {previewLoading ? (
                <div className="rounded-lg border border-gray-200 bg-gray-50/40 px-3 py-3 text-[12px] text-gray-400">
                  Checking exactly what's kept on the card you keep…
                </div>
              ) : preview && (
                <div className="rounded-lg border border-gray-200 overflow-hidden">
                  <div className="px-3 py-1.5 bg-gray-50 border-b border-gray-200 flex items-center gap-2">
                    <span className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">
                      The card you keep
                    </span>
                    <div className="flex gap-1">
                      {preview.ents.map((e) => (
                        <EntityBadge key={e} id={e} />
                      ))}
                    </div>
                  </div>
                  <div className="px-3 py-2">
                    <Field label="Name" value={preview.name} />
                    <Field label="Company" value={preview.co} />
                    <Field label="City" value={preview.city ? `${preview.city} ${preview.flag ?? ""}`.trim() : undefined} />
                    <Field label="Role" value={preview.role} />
                    <Field label="Email" value={preview.email} />
                    <Field label="Phone" value={preview.phone} />
                    <Field label="WhatsApp" value={preview.whatsapp} />
                    {(preview.extraEmails.length > 0 || preview.extraPhones.length > 0) && (
                      <div className="mt-1.5 pt-1.5 border-t border-gray-100 text-[11px] text-gray-500">
                        Also kept:{" "}
                        {[...preview.extraEmails, ...preview.extraPhones].join(" · ")}
                      </div>
                    )}
                    {previewEstimate && (
                      <div className="mt-1.5 pt-1.5 border-t border-amber-100 text-[11px] text-amber-700">
                        Showing an estimate — couldn't load the exact preview just now. The merge still
                        keeps everything; a few kept contact details may not be listed here.
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* History impact (summed across all folded-in cards) */}
              {losers.some((l) => l.uuid) && (impactError ? (
                <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[12px] text-amber-700">
                  Couldn't check how much history will move right now — proceed carefully, or try again in a moment.
                </div>
              ) : (
                <div className="rounded-lg bg-blue-50/60 border border-blue-100 px-3 py-2 text-[12px] text-gray-700">
                  {movingTotal === null ? (
                    <span className="text-gray-400">Counting history to move…</span>
                  ) : movingTotal === 0 ? (
                    <span>
                      Nothing in the folded-in cards' conversations, inquiries or documents — their contact details
                      and any other records still merge across.
                    </span>
                  ) : (
                    <span>
                      <span className="font-semibold">{impact!.conversations}</span> conversation
                      {impact!.conversations === 1 ? "" : "s"},{" "}
                      <span className="font-semibold">{impact!.inquiries}</span> inquir
                      {impact!.inquiries === 1 ? "y" : "ies"} and{" "}
                      <span className="font-semibold">{impact!.documents}</span> document
                      {impact!.documents === 1 ? "" : "s"} move onto {firstName(winner.name)}.
                    </span>
                  )}
                </div>
              ))}

              {!allSynced && (
                <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-700">
                  One of these contacts isn't synced to the backend yet, so it can't be merged. Open and save it
                  once, then try again.
                </div>
              )}

              {error && (
                <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-[11px] text-red-700">
                  {error}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer actions — only once at least one duplicate is in play */}
        {inReview && (
          <div className="border-t border-gray-200 px-4 py-3 shrink-0 space-y-2">
            <p className="text-[10.5px] text-gray-400 leading-snug">
              If a merge turns out wrong, you can undo it later from the kept card's profile.
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={() => { setCards([primary]); setWinnerKey(cardKey(primary)); setPickerValue(""); setError(null); }}
                className="px-3 py-1.5 text-[12px] rounded-md border border-gray-200 text-gray-600 hover:bg-gray-50 font-medium"
                disabled={busy}
              >
                Back
              </button>
              <button
                onClick={handleConfirm}
                disabled={!allSynced || busy || previewLoading}
                className={`flex-1 px-3 py-1.5 text-[12px] rounded-md font-semibold text-white ${
                  !allSynced || busy || previewLoading ? "bg-gray-300 cursor-not-allowed" : "bg-gray-900 hover:bg-black"
                }`}
              >
                {busy
                  ? "Merging…"
                  : previewLoading
                    ? "Checking what's kept…"
                    : `Merge ${losers.length === 1 ? "into" : `${losers.length} into`} ${firstName(winner.name)}`}
              </button>
            </div>
          </div>
        )}
      </div>

      <style>{`@keyframes slideIn { from { transform: translateX(16px); opacity: .4 } to { transform: translateX(0); opacity: 1 } }`}</style>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(body, document.body);
}
