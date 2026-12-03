"use client";

/* ═══ LanguageTierPicker — the shared three-tier language chooser ═══

   One component behind BOTH surfaces that edit the preference (the
   first-run welcome card and Account → Personal preferences →
   Languages), so the tiers can never drift apart visually or in rules.

   Tiers (brief language-tiers-onboarding decision 1/2):
     Mother tongue — one or more, REQUIRED, no preselection
     Fluent        — read without translation
     Getting by    — partly understood; original + translation together

   Rules encoded here:
   - A language lives in ONE tier — tapping it in another tier MOVES it.
   - Each tier shows the 7 engine languages as chips first, plus any
     selected broad-list codes; "More languages…" opens an inline
     search over the full catalogue (trade languages ranked first).
   - The ARRIVAL strip cycles the engine languages inside the reading
     set (tier-preference order). When NO reading language is supported
     the honest supported-pick block appears (chips + tier choice) —
     never a silent English default (decision 3).
   - `enforceValid` (the Account panel) blocks taps that would leave
     zero mothers or zero supported reading languages, with a quiet
     inline reason; the card leaves those states reachable and gates
     Continue instead. */

import { useMemo, useRef, useState } from "react";
import {
  LANGS,
  LANG_META,
  asWrittenSetOf,
  eligibleArrivals,
  langLabel,
  type Lang,
} from "@/lib/lang/userLanguages";
import { ENGINE_LANGUAGES, searchLanguages } from "@/lib/lang/languageList";

export type TierId = "mothers" | "fluent" | "gettingBy";

export interface TierValue {
  mothers: string[];
  fluent: string[];
  gettingBy: string[];
}

export const TIER_LABEL: Record<TierId, string> = {
  mothers: "Mother tongue",
  fluent: "Fluent",
  gettingBy: "Getting by",
};

const TIER_HINT: Record<TierId, string> = {
  mothers: "one or more — what you grew up speaking",
  fluent: "read without translation",
  gettingBy: "partly understand — you'll see original and translation together",
};

/** Move-or-toggle: tap in its own tier removes it; tap elsewhere moves it. */
export function toggleTier(value: TierValue, tier: TierId, code: string): TierValue {
  const c = code.toLowerCase();
  const strip = (arr: string[]) => arr.filter((x) => x !== c);
  const next: TierValue = {
    mothers: strip(value.mothers),
    fluent: strip(value.fluent),
    gettingBy: strip(value.gettingBy),
  };
  if (!value[tier].includes(c)) next[tier] = [...next[tier], c];
  return next;
}

function chipClass(active: boolean, tier: TierId): string {
  const base =
    "rounded-md px-2.5 py-1.5 border text-[11px] font-medium transition-colors ";
  if (!active) return base + "bg-white border-gray-200 text-gray-500 hover:bg-gray-50";
  if (tier === "mothers") return base + "bg-accent text-white border-accent";
  if (tier === "fluent") return base + "bg-gray-100 border-gray-300 text-gray-800";
  return base + "bg-gray-50 border-gray-300 border-dashed text-gray-700";
}

/* ─── One tier section: engine chips + selected broad codes + search ── */

function TierSection({
  tier,
  value,
  onToggle,
}: {
  tier: TierId;
  value: TierValue;
  onToggle: (tier: TierId, code: string) => void;
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = value[tier];
  /* Engine 7 first, then selected non-engine codes so a picked Hebrew
     stays visible as a chip. */
  const engineCodes = ENGINE_LANGUAGES.map((e) => e.code);
  const extraSelected = selected.filter((c) => !engineCodes.includes(c));

  const results = useMemo(
    () => (searchOpen ? searchLanguages(query).slice(0, 40) : []),
    [searchOpen, query],
  );

  const otherTierOf = (code: string): TierId | null => {
    if (tier !== "mothers" && value.mothers.includes(code)) return "mothers";
    if (tier !== "fluent" && value.fluent.includes(code)) return "fluent";
    if (tier !== "gettingBy" && value.gettingBy.includes(code)) return "gettingBy";
    return null;
  };

  return (
    <div>
      <div className="text-[11px] font-medium text-gray-600 mb-1.5">
        {TIER_LABEL[tier]}
        <span className="text-gray-400 font-normal"> — {TIER_HINT[tier]}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {engineCodes.map((code) => {
          const active = selected.includes(code);
          const elsewhere = otherTierOf(code);
          return (
            <button
              key={code}
              type="button"
              role="checkbox"
              aria-checked={active}
              onClick={() => onToggle(tier, code)}
              title={
                elsewhere ? `Currently under ${TIER_LABEL[elsewhere]} — tap to move here` : undefined
              }
              className={
                chipClass(active, tier) + (elsewhere ? " opacity-60" : "")
              }
            >
              {LANG_META[code as Lang].name}
            </button>
          );
        })}
        {extraSelected.map((code) => (
          <button
            key={code}
            type="button"
            role="checkbox"
            aria-checked
            onClick={() => onToggle(tier, code)}
            className={chipClass(true, tier)}
          >
            {langLabel(code)}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            setSearchOpen((v) => !v);
            setQuery("");
            window.setTimeout(() => inputRef.current?.focus(), 0);
          }}
          className="rounded-md px-2.5 py-1.5 border border-gray-200 bg-white text-[11px] text-gray-400 hover:bg-gray-50 hover:text-gray-600 transition-colors"
        >
          {searchOpen ? "Close" : "More languages…"}
        </button>
      </div>

      {searchOpen && (
        <div className="mt-1.5 border border-gray-200 rounded-md bg-white">
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search any language — Hebrew, Gujarati, Armenian…"
            className="w-full text-[12px] px-2.5 py-1.5 bg-transparent text-gray-800 placeholder:text-gray-400 focus:outline-none border-b border-gray-100"
          />
          <div className="max-h-[150px] overflow-y-auto p-1.5 flex flex-wrap gap-1">
            {results.map((e) => {
              const active = selected.includes(e.code);
              const elsewhere = otherTierOf(e.code);
              return (
                <button
                  key={e.code}
                  type="button"
                  onClick={() => onToggle(tier, e.code)}
                  title={
                    elsewhere
                      ? `Currently under ${TIER_LABEL[elsewhere]} — tap to move here`
                      : undefined
                  }
                  className={chipClass(active, tier) + (elsewhere ? " opacity-60" : "")}
                >
                  {e.native !== e.name ? `${e.native} · ${e.name}` : e.name}
                  {elsewhere ? " ↩" : ""}
                </button>
              );
            })}
            {results.length === 0 && (
              <div className="text-[11px] text-gray-400 px-1 py-0.5">
                No language matches “{query}”.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ─── The full picker ────────────────────────────────────────────── */

export function LanguageTierPicker({
  value,
  onChange,
  onArrival,
  enforceValid = false,
}: {
  value: TierValue;
  onChange: (next: TierValue) => void;
  /** The honest supported-pick edge binds arrival to its chip tap. */
  onArrival: (next: Lang) => void;
  /** Panel mode: block taps that would invalidate a SAVED state. */
  enforceValid?: boolean;
}) {
  const [blocked, setBlocked] = useState<string | null>(null);
  /* The unsupported-edge tier choice ("add English as: fluent / getting
     by") — remembered per open, applied on chip tap. */
  const [edgeTier, setEdgeTier] = useState<Exclude<TierId, "mothers"> | null>(null);

  const eligible = eligibleArrivals(value);
  const hasMother = value.mothers.length > 0;
  const unsupportedEdge = hasMother && eligible.length === 0;

  function handleToggle(tier: TierId, code: string) {
    const next = toggleTier(value, tier, code);
    if (enforceValid) {
      if (next.mothers.length === 0) {
        setBlocked("Keep at least one mother tongue — add another before removing this one.");
        return;
      }
      if (eligibleArrivals(next).length === 0) {
        setBlocked(
          "SPRKS needs one language it can write to you in — keep or add one of the seven supported ones.",
        );
        return;
      }
    }
    setBlocked(null);
    onChange(next);
  }

  return (
    <div className="space-y-4">
      <TierSection tier="mothers" value={value} onToggle={handleToggle} />
      <TierSection tier="fluent" value={value} onToggle={handleToggle} />
      <TierSection tier="gettingBy" value={value} onToggle={handleToggle} />

      {blocked && (
        <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">
          {blocked}
        </div>
      )}

      {/* Honest supported-pick edge: every reading language is outside
          the 7 SPRKS can write. Demand one, into the tier THEY choose —
          never silently English (decision 3). */}
      {unsupportedEdge && (
        <div className="border border-amber-200 bg-amber-50 rounded-md px-3 py-2 space-y-1.5">
          <div className="text-[11px] font-medium text-amber-800">
            SPRKS can write to you in these — pick the one you read best
          </div>
          <div className="flex items-center gap-1.5 text-[10px] text-amber-700">
            Add it as
            {(["fluent", "gettingBy"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setEdgeTier(t)}
                className={
                  "rounded px-1.5 py-0.5 border text-[10px] font-medium " +
                  (edgeTier === t
                    ? "bg-white border-amber-400 text-amber-900"
                    : "bg-transparent border-amber-200 text-amber-700 hover:bg-white/60")
                }
              >
                {t === "fluent" ? "Fluent" : "Getting by"}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {LANGS.map((l) => (
              <button
                key={l}
                type="button"
                disabled={!edgeTier}
                title={!edgeTier ? "First choose Fluent or Getting by above" : undefined}
                onClick={() => {
                  if (!edgeTier) return;
                  handleToggle(edgeTier, l);
                  onArrival(l);
                }}
                className={
                  "rounded-md px-2.5 py-1.5 border text-[11px] font-medium transition-colors " +
                  (edgeTier
                    ? "bg-white border-amber-300 text-gray-700 hover:bg-amber-100"
                    : "bg-white/50 border-amber-200 text-gray-400")
                }
              >
                {LANG_META[l].name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ─── Arrival strip + reading summary ────────────────────────────── */

export function ArrivalSummary({
  value,
  arrival,
  onArrival,
}: {
  value: TierValue;
  arrival: Lang | null;
  onArrival: (next: Lang) => void;
}) {
  const eligible = eligibleArrivals(value);
  const asWritten = asWrittenSetOf(value);
  const cycle = () => {
    if (!arrival || eligible.length < 2) return;
    const i = eligible.indexOf(arrival);
    onArrival(eligible[(i + 1) % eligible.length] ?? eligible[0]);
  };

  if (!arrival) {
    return (
      <div className="border border-gray-200 bg-gray-50 rounded-md px-3 py-2 text-[11px] text-gray-500">
        Pick at least one mother tongue — briefings, summaries and
        translations then arrive in a language you read.
      </div>
    );
  }

  return (
    <div className="border border-gray-200 bg-gray-50 rounded-md px-3 py-2 text-[11px] text-gray-600 space-y-0.5">
      <div>
        Briefings, summaries and translations arrive in{" "}
        <span className="font-medium text-gray-800">{langLabel(arrival)}</span>
        {eligible.length > 1 && (
          <button
            type="button"
            onClick={cycle}
            className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded border border-gray-300 bg-white text-gray-600 hover:bg-gray-100 align-middle"
          >
            change
          </button>
        )}
      </div>
      <div>
        {asWritten.length > 0 && (
          <>
            You read{" "}
            <span className="font-medium text-gray-800">
              {asWritten.map((c) => langLabel(c)).join(", ")}
            </span>{" "}
            as written
          </>
        )}
        {value.gettingBy.length > 0 && (
          <>
            {asWritten.length > 0 ? " · " : ""}
            <span className="font-medium text-gray-800">
              {value.gettingBy.map((c) => langLabel(c)).join(", ")}
            </span>{" "}
            shows both
          </>
        )}
        {(asWritten.length > 0 || value.gettingBy.length > 0) && " · the rest is translated"}
      </div>
    </div>
  );
}
