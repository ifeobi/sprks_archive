"use client";

/* The one filter band shared by all three lenses: search + WHO avatar chips +
 * WHAT buckets (with an inside-bucket drill-down popover) + WHEN chips, plus an
 * overflow for "include opens/views" and the "worth a look" presets. Replaces
 * the six legacy query-builder controls. */

import { useState } from "react";
import type { Facets, WhenRange } from "./activityTypes";
import { PRESETS } from "./activityTypes";
import { BUCKETS, BUCKET_LABEL, type Bucket } from "./classification";
import { bucketSections } from "./bucketSections";

const CHIP = "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] transition-colors cursor-pointer";
const CHIP_ON = "border-gray-900 bg-gray-900 text-white";
const CHIP_OFF = "border-gray-200 bg-white text-gray-600 hover:bg-gray-50";

function initials(label: string): string {
  const parts = label.replace(/@.*/, "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/* email-style labels shorten gracefully (never a raw email as a chip name). */
function chipName(label: string): string {
  const local = label.includes("@") ? label.split("@")[0] : label;
  const first = local.replace(/[._-]+/g, " ").trim().split(/\s+/)[0] || local;
  return first.charAt(0).toUpperCase() + first.slice(1);
}

export type BandProps = {
  facets: Facets;
  facetsLoading: boolean;
  who: string; // "everyone" | "robots" | actorId
  setWho: (w: string) => void;
  what: string; // "all" | bucket
  setWhat: (b: string) => void;
  drillTables: string[] | null;
  setDrillTables: (t: string[] | null) => void;
  when: WhenRange;
  setWhen: (w: WhenRange) => void;
  from: string;
  to: string;
  setFrom: (v: string) => void;
  setTo: (v: string) => void;
  qRaw: string;
  setQRaw: (v: string) => void;
  preset: string | null;
  setPreset: (p: string | null) => void;
  includeViews: boolean;
  setIncludeViews: (v: boolean) => void;
};

export function ActivityFilterBand(p: BandProps) {
  const [drillOpen, setDrillOpen] = useState<string | null>(null);
  const [overflowOpen, setOverflowOpen] = useState(false);

  const persons = p.facets.who.filter((w) => !w.isMachine && w.actorId);
  const hasRobots = p.facets.machineTotal > 0 || p.facets.who.some((w) => w.isMachine);

  // Which buckets to show: those with rows in the current facet, canonically
  // ordered, plus the selected one (so you can always deselect). No dead chips.
  const bucketsToShow = BUCKETS.filter(
    (b) => (p.facets.what[b] ?? 0) > 0 || p.what === b,
  );

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4 mb-4 relative">
      <div className="flex items-center gap-2 mb-3">
        <input
          type="text"
          value={p.qRaw}
          onChange={(e) => p.setQRaw(e.target.value)}
          placeholder="Search activity…"
          className="w-56 px-2.5 py-1.5 rounded-md border border-gray-200 bg-white text-gray-700 placeholder:text-gray-400 focus:outline-none focus:border-gray-400 text-[11px]"
        />
        <button
          onClick={() => setOverflowOpen((v) => !v)}
          className={CHIP + " ml-auto " + (p.includeViews || p.preset ? CHIP_ON : CHIP_OFF)}
          title="More filters"
        >
          {p.preset ? PRESETS.find((x) => x.id === p.preset)?.label ?? "More" : "More ▾"}
        </button>
      </div>

      {/* WHO */}
      <FilterRow label="WHO">
        <Chip on={p.who === "everyone"} onClick={() => p.setWho("everyone")}>
          Everyone
        </Chip>
        {persons.map((w) => (
          <Chip key={w.actorId!} on={p.who === w.actorId} onClick={() => p.setWho(w.actorId!)}>
            <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-gray-200 text-gray-600 text-[8px] font-semibold">
              {initials(w.actorLabel)}
            </span>
            {chipName(w.actorLabel)}
          </Chip>
        ))}
        {hasRobots && (
          <Chip on={p.who === "robots"} onClick={() => p.setWho("robots")}>
            <span className="text-gray-400">⚙</span> Robots
          </Chip>
        )}
      </FilterRow>

      {/* WHAT */}
      <FilterRow label="WHAT">
        <Chip
          on={p.what === "all" && !p.drillTables}
          onClick={() => {
            p.setWhat("all");
            p.setDrillTables(null);
          }}
        >
          Everything
        </Chip>
        {bucketsToShow.map((b) => (
          <div key={b} className="relative">
            <Chip
              on={p.what === b}
              onClick={() => {
                p.setWhat(b);
                p.setDrillTables(null);
                setDrillOpen(null);
              }}
            >
              {BUCKET_LABEL[b]}
              <span className="text-[9px] tabular-nums opacity-60">{p.facets.what[b] ?? 0}</span>
              {bucketSections(b).length > 1 && (
                <span
                  onClick={(e) => {
                    e.stopPropagation();
                    p.setWhat(b);
                    setDrillOpen(drillOpen === b ? null : b);
                  }}
                  className="ml-0.5 opacity-60 hover:opacity-100"
                  title="Narrow to a section"
                >
                  ⋯
                </span>
              )}
            </Chip>
            {drillOpen === b && (
              <DrillPopover
                bucket={b}
                active={p.drillTables}
                onPick={(tables) => {
                  p.setDrillTables(tables);
                  setDrillOpen(null);
                }}
                onClear={() => {
                  p.setDrillTables(null);
                  setDrillOpen(null);
                }}
              />
            )}
          </div>
        ))}
      </FilterRow>

      {/* WHEN */}
      <FilterRow label="WHEN">
        <Chip on={p.when === "today"} onClick={() => p.setWhen("today")}>Today</Chip>
        <Chip on={p.when === "7d"} onClick={() => p.setWhen("7d")}>7 days</Chip>
        <Chip on={p.when === "30d"} onClick={() => p.setWhen("30d")}>30 days</Chip>
        <Chip on={p.when === "custom"} onClick={() => p.setWhen("custom")}>Pick dates</Chip>
        {p.when === "custom" && (
          <span className="inline-flex items-center gap-1 ml-1">
            <input
              type="date"
              value={p.from}
              onChange={(e) => p.setFrom(e.target.value)}
              className="px-2 py-1 rounded-md border border-gray-200 bg-white text-gray-600 text-[11px]"
            />
            <span className="text-gray-400 text-[11px]">→</span>
            <input
              type="date"
              value={p.to}
              onChange={(e) => p.setTo(e.target.value)}
              className="px-2 py-1 rounded-md border border-gray-200 bg-white text-gray-600 text-[11px]"
            />
          </span>
        )}
      </FilterRow>

      {/* Overflow — include views + worth-a-look presets */}
      {overflowOpen && (
        <div className="mt-3 pt-3 border-t border-gray-100">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => p.setIncludeViews(!p.includeViews)}
              className={CHIP + " " + (p.includeViews ? CHIP_ON : CHIP_OFF)}
            >
              {p.includeViews ? "Opens & views shown" : "Include opens & views"}
            </button>
            <span className="text-[9px] uppercase tracking-wide text-gray-400 ml-2">Worth a look</span>
            {PRESETS.map((pr) => (
              <button
                key={pr.id}
                onClick={() => p.setPreset(p.preset === pr.id ? null : pr.id)}
                className={CHIP + " " + (p.preset === pr.id ? CHIP_ON : CHIP_OFF)}
                title={pr.rule}
              >
                {pr.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function FilterRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-1">
      <span className="text-[9px] uppercase tracking-wide text-gray-400 w-10 shrink-0 pt-1.5">{label}</span>
      <div className="flex items-center gap-1.5 flex-wrap">{children}</div>
    </div>
  );
}

function Chip({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button onClick={onClick} className={CHIP + " " + (on ? CHIP_ON : CHIP_OFF)}>
      {children}
    </button>
  );
}

function DrillPopover({
  bucket,
  active,
  onPick,
  onClear,
}: {
  bucket: Bucket;
  active: string[] | null;
  onPick: (tables: string[]) => void;
  onClear: () => void;
}) {
  const sections = bucketSections(bucket);
  return (
    <div className="absolute z-20 top-full left-0 mt-1 w-52 rounded-lg border border-gray-200 bg-white shadow-lg p-1.5 text-[11px]">
      <div className="text-[9px] uppercase tracking-wide text-gray-400 px-2 py-1">
        {BUCKET_LABEL[bucket]} — sections
      </div>
      <button
        onClick={onClear}
        className={
          "w-full text-left px-2 py-1 rounded-md hover:bg-gray-50 " +
          (!active ? "text-gray-900 font-medium" : "text-gray-600")
        }
      >
        All {BUCKET_LABEL[bucket].toLowerCase()}
      </button>
      {sections.map((s) => {
        const on = active && s.tables.every((t) => active.includes(t)) && active.length === s.tables.length;
        return (
          <button
            key={s.label}
            onClick={() => onPick(s.tables)}
            className={
              "w-full text-left px-2 py-1 rounded-md hover:bg-gray-50 " +
              (on ? "text-gray-900 font-medium" : "text-gray-600")
            }
          >
            {s.label}
          </button>
        );
      })}
    </div>
  );
}
