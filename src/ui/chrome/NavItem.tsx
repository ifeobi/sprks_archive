import type { MouseEvent, ReactNode } from "react";
import { icons } from "@/ui/Icons";
import type { NavSignal } from "@/ui/chrome/nav";

/* ═══ NavItem — shared nav button used throughout Sidebar ═══ */
/* Extracted from prototype. Spacing rebalanced 2026-06-10 (196px rail):
   px-2.5 rows, gap-2, indent ladder 10+12/level — chip styling untouched. */

type NavItemProps = {
  icon: ReactNode;
  label: string;
  isActive: boolean;
  onClick: () => void;
  indent?: number;
  chevron?: boolean;
  chevronOpen?: boolean;
  signal?: NavSignal;
  /** Fired when the user clicks the signal badge specifically (as opposed
      to clicking the label/icon area). NavBadge stops propagation so the
      outer button's onClick doesn't also fire. Used for click-to-filter. */
  onBadgeClick?: () => void;
  /** Render greyed-out + not-clickable. Used for sections shipped as
      placeholders (e.g. SampleRetailCo / Outreach in 2026-04 while the
      proper builds are in flight). Preserves the icon + label in nav so
      the section stays discoverable. Silent — no badge, no tooltip. */
  disabled?: boolean;
  /** Same greyed visual as `disabled`. Used when the user has hidden
      the section from their sidebar via Account → Sidebar visibility.
      Identical render to `disabled` — both states converge to "icon +
      label, greyed, unclickable, no chatter". Either prop suppresses
      interaction. */
  userHidden?: boolean;
};

export function NavItem({
  icon,
  label,
  isActive,
  onClick,
  indent = 0,
  chevron,
  chevronOpen,
  signal,
  onBadgeClick,
  disabled,
  userHidden,
}: NavItemProps) {
  /* Both `userHidden` (user pref) and `disabled` (build placeholder)
     render identically: icon + label greyed out, no badge, no tooltip,
     no click. The two flags exist so callers can toggle independently
     but the user-facing state is intentionally indistinguishable. */
  if (userHidden || disabled) {
    return (
      <div
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-[13px] text-gray-300 cursor-default select-none"
        style={{ paddingLeft: `${10 + indent * 12}px` }}
      >
        <span className="w-4 flex items-center justify-center shrink-0 opacity-50">{icon}</span>
        <span className="flex-1 truncate min-w-0">{label}</span>
      </div>
    );
  }
  return (
    <button
      onClick={onClick}
      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left transition-all text-[13px] ${
        isActive
          ? "bg-gray-100 text-gray-900 font-medium"
          : "text-gray-800 hover:bg-gray-50 hover:text-gray-900"
      }`}
      style={{ paddingLeft: `${10 + indent * 12}px` }}
    >
      <span className="w-4 flex items-center justify-center shrink-0 opacity-[0.85]">{icon}</span>
      <span className="flex-1 truncate min-w-0">{label}</span>
      {signal && <NavBadge signal={signal} onClick={onBadgeClick} />}
      {chevron && (
        <span
          className={`transition-transform text-gray-300 text-[8px] ${
            chevronOpen ? "" : "rotate-[-90deg]"
          }`}
        >
          {icons.chev}
        </span>
      )}
    </button>
  );
}

/* ═══ NavBadge — signal rendering ═══
   Two visual modes:
   1. Count chip (signal.count defined) — small gray pill with colored dot
      (red/amber/blue) + number. Gray tone is shown as number-only (no dot)
      because gray = contextual, not urgent.
   2. Rollup dot (signal.count undefined) — standalone small dot used on
      entity and group headers to summarise descendant severity.

   If `onClick` is provided, the badge becomes a clickable hotspot that
   stops propagation — used for click-to-filter where clicking the badge
   applies a filter but clicking the rest of the row navigates normally. */
export function NavBadge({
  signal,
  onClick,
}: {
  signal: NavSignal;
  onClick?: () => void;
}) {
  const dotColor =
    signal.tone === "red"
      ? "bg-red-500"
      : signal.tone === "amber"
      ? "bg-amber-500"
      : signal.tone === "blue"
      ? "bg-accent"
      : "bg-gray-400";

  const clickProps = onClick
    ? {
        onClick: (e: MouseEvent) => {
          e.stopPropagation();
          onClick();
        },
        role: "button",
        tabIndex: 0,
        className: "cursor-pointer hover:opacity-80 transition-opacity",
      }
    : {};

  // Standalone rollup dot (no count)
  if (signal.count === undefined) {
    return (
      <span
        {...clickProps}
        title={signal.tooltip}
        aria-label={signal.tooltip || `${signal.tone} alert`}
        className={
          `w-2 h-2 rounded-full shrink-0 ${dotColor}` +
          (clickProps.className ? " " + clickProps.className : "")
        }
      />
    );
  }

  // Count chip (with optional colored dot for non-gray tones)
  const displayCount = signal.count > 99 ? "99+" : String(signal.count);
  return (
    <span
      {...clickProps}
      title={signal.tooltip}
      aria-label={signal.tooltip || `${signal.count} ${signal.tone} signals`}
      className={
        "flex items-center gap-1.5 bg-gray-100 rounded-md px-2 py-0.5" +
        (clickProps.className ? " " + clickProps.className : "")
      }
    >
      {signal.tone !== "gray" && (
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
      )}
      <span className="text-[10px] text-gray-500 font-medium tabular-nums">
        {displayCount}
      </span>
    </span>
  );
}
