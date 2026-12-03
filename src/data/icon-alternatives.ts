/* Icon alternatives — used by the Settings → Systems → Icons tab (chooser)
   and src/ui/NavIcon.tsx (live sidebar override). Picks made on the Icons
   tab write to localStorage under ICON_OVERRIDE_KEY; the real sidebar reads
   the same key and renders the chosen alt instead of the bespoke SVG from
   src/ui/Icons.tsx.

   STABLE IDs (v2): every alt has a permanent `id` (kebab-case slug). All
   localStorage shapes — picks, likes, dislikes — reference alts BY ID, never
   by index. Source-file edits (add/remove/reorder alts) NEVER invalidate
   the user's marks, because the marks are glued to the icon, not its
   position. This replaces the index-based v1 storage which corrupted on
   every refactor.

   Storage shape (v2):
     overrides: { [rowKey]: altId }
     likes:     { [rowKey]: altId[] }
     dislikes:  { [rowKey]: altId[] }
   Example: { "cockpit": "compass" } → render the alt with id "compass" for the cockpit nav icon.

   IDENTIFIABILITY RULE: every alternative must clearly read as the section
   it's for. No generic shapes. SVG markup is stored as a raw inner-HTML
   string so it can live in a data file (no JSX). The shared <AltSvg>
   component wraps it with the correct stroke/fill/viewBox.

   REJECTION DISCIPLINE: when alts are dropped via Settings → Icons, the
   rejected concept is logged to src/docs/icon-rejection-history.md so
   future generations don't resuggest. Read that file before adding new
   alts to any row.

   ID DISCIPLINE: when adding a NEW alt, give it a fresh id that's never
   appeared in this file or in icon-rejection-history.md (so old localStorage
   marks tagged to that id-name don't accidentally re-attach to the wrong
   shape). When KEEPING an alt across a refactor, the id MUST stay
   identical so user marks survive.
*/

export type IconAlt = {
  /** Permanent stable identifier — kebab-case, unique within the row.
      Once assigned, NEVER change. Marks in localStorage are tied to this. */
  id: string;
  /** Human-readable name (shown on hover, in Copy guidance export) */
  name: string;
  /** Raw SVG inner contents — paths, circles, rects, etc. as an HTML string */
  inner: string;
  /** Defaults to 16 (matches the bespoke icons in src/ui/Icons.tsx) */
  size?: number;
  /** When true: fill=currentColor, stroke=currentColor (filled silhouette).
      When false/undefined: fill=none, stroke=currentColor (line icon). */
  filled?: boolean;
};

/** Override map: rowKey → altId (which alt is the live pick for that row). */
export type IconOverrides = Record<string, string>;

export const ICON_OVERRIDE_KEY = "sprks-icon-overrides-v2";
export const ICON_OVERRIDE_EVENT = "sprks-icons-changed";

export function readOverrides(): IconOverrides {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(ICON_OVERRIDE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function writeOverrides(o: IconOverrides) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(ICON_OVERRIDE_KEY, JSON.stringify(o));
    window.dispatchEvent(new Event(ICON_OVERRIDE_EVENT));
  } catch {}
}

/** Look up an alt within a row by its stable id. Returns undefined if no
    alt with that id exists in the row (e.g. it was deleted in a refactor —
    in that case the consumer should fall back to the bespoke icon). */
export function findAltById(rowKey: string, altId: string): IconAlt | undefined {
  return ICON_ALTS[rowKey]?.find((a) => a.id === altId);
}

export const ICON_ALTS: Record<string, IconAlt[]> = {
  /* COCKPIT — command/monitoring view. Style anchors: gauge, pulse,
     crosshair, compass, dashboard panel. Avoid eyes / telescopes /
     bullseyes / radar dishes (rejected 2026-05-07). */
  cockpit: [
    { id: "gauge", name: "Gauge", size: 18, inner: '<path d="M2 13a7 7 0 0 1 14 0"/><path d="M9 13L13 6"/><circle cx="9" cy="13" r="0.8" fill="currentColor"/>' },
    { id: "pulse", name: "Pulse", size: 18, inner: '<path d="M1 9h3l1.5-4 2 8 1.5-3 1.5 1h6"/>' },
    { id: "crosshair", name: "Crosshair", size: 18, inner: '<circle cx="9" cy="9" r="6"/><path d="M9 1v3M9 15v2M1 9h3M15 9h2"/><circle cx="9" cy="9" r="1" fill="currentColor"/>' },
    { id: "compass", name: "Compass", size: 18, inner: '<circle cx="9" cy="9" r="7"/><path d="M9 4l2 5L9 14L7 9z"/><circle cx="9" cy="9" r="0.6" fill="currentColor"/>' },
    { id: "dashboard-panel", name: "Dashboard panel", size: 18, inner: '<rect x="2" y="3" width="14" height="12" rx="1.5"/><circle cx="6" cy="9" r="2.5"/><path d="M6 9L8 7"/><rect x="11" y="7" width="3" height="2"/><rect x="11" y="11" width="3" height="2"/>' },
  ],

  /* OPERATIONS — admin/personas/team handoffs. Style anchors: 3-node
     handoff, org tree, people circle. Avoid handshakes / gears /
     workflow-rectangles / single-conductor (rejected 2026-05-07). */
  ops: [
    { id: "node3-handoff", name: "3-node handoff", size: 18, inner: '<circle cx="5" cy="6" r="1.8"/><circle cx="13" cy="6" r="1.8"/><circle cx="9" cy="13" r="1.8"/><path d="M6.5 7L11.5 7M5.5 7.5L8 11.5M12.5 7.5L10 11.5"/>' },
    { id: "org-tree", name: "Org tree", size: 18, inner: '<circle cx="9" cy="3" r="1.5"/><circle cx="4" cy="13" r="1.5"/><circle cx="9" cy="13" r="1.5"/><circle cx="14" cy="13" r="1.5"/><path d="M9 4.5v3M4 11.5v-3h10v3M9 8v3.5"/>' },
    { id: "people-circle", name: "People circle", size: 18, inner: '<circle cx="9" cy="5" r="2"/><circle cx="4" cy="13" r="2"/><circle cx="14" cy="13" r="2"/><path d="M9 7v4M7 13l1.5-1M11 13l-1.5-1"/>' },
  ],

  /* OVERVIEW (dash) — summary stats. Style anchors: 4-square grid, bar
     chart. Avoid donuts / window grids / KPI tiles / 3-panel layouts
     (rejected 2026-05-07). */
  dash: [
    { id: "four-squares", name: "Four squares (current)", inner: '<rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1"/><rect x="9" y="1.5" width="5.5" height="5.5" rx="1"/><rect x="1.5" y="9" width="5.5" height="5.5" rx="1"/><rect x="9" y="9" width="5.5" height="5.5" rx="1"/>' },
    { id: "bar-chart", name: "Bar chart", inner: '<path d="M2 14h12"/><rect x="3" y="8" width="2" height="6" rx="0.3"/><rect x="7" y="5" width="2" height="9" rx="0.3"/><rect x="11" y="10" width="2" height="4" rx="0.3"/>' },
    { id: "pie-wedge", name: "Pie wedge", inner: '<circle cx="8" cy="8" r="6"/><path d="M8 2v6h6"/>' },
    { id: "line-chart", name: "Line chart", inner: '<path d="M2 13h12M2 13V3"/><path d="M3 11l3-4 3 2 4-5"/>' },
    { id: "stacked-bars", name: "Stacked bars", inner: '<path d="M2 14h12"/><rect x="3" y="9" width="2" height="5"/><rect x="3" y="6" width="2" height="3" fill="currentColor"/><rect x="7" y="6" width="2" height="8"/><rect x="7" y="3" width="2" height="3" fill="currentColor"/><rect x="11" y="11" width="2" height="3"/><rect x="11" y="8" width="2" height="3" fill="currentColor"/>' },
  ],

  /* INBOX — incoming messages. Style anchors: speech tray, envelope,
     tray, paper plane, speech stack. Avoid bells / mailboxes / sealed
     letters / two-bubbles / tray-with-arrow (rejected 2026-05-07). */
  inbox: [
    { id: "speech-tray", name: "Speech tray (current)", size: 18, inner: '<path d="M14 10.5 Q14 11.5 13 11.5 L5 11.5 L2 14.5 L2 3.5 Q2 2.5 3 2.5 L13 2.5 Q14 2.5 14 3.5 Z"/>' },
    { id: "envelope", name: "Envelope", size: 18, inner: '<rect x="2" y="4" width="14" height="10" rx="1"/><path d="M2 5l7 5 7-5"/>' },
    { id: "tray", name: "Tray", size: 18, inner: '<path d="M2 10v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3M2 10l2-7h10l2 7M2 10h4l1 2h4l1-2h4"/>' },
    { id: "paper-plane", name: "Paper plane", size: 18, inner: '<path d="M16 2L1 8l6 2 2 6z"/><path d="M16 2L7 10"/>' },
    { id: "speech-stack", name: "Speech stack", size: 18, inner: '<path d="M2 11h8a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1z"/><path d="M5 13h8a1 1 0 0 0 1-1V8M5 13l-1 2v-2"/>' },
    { id: "open-envelope", name: "Open envelope", size: 18, inner: '<path d="M2 7v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7L9 12z"/><path d="M2 7l7-5 7 5"/>' },
  ],

  /* TEAM — the internal floor: channels, teammate DMs, the approval queue.
     Sits directly under Inbox in the Desk group.

     Two collisions constrain this row, and both are only visible with the
     glyphs in the real sidebar:
       · `ops` is ALREADY a three-node linked triangle, so a plain connected
         trio here reads as a duplicate of Settings.
       · `contacts` is a person bust two rows down, so person-cluster shapes
         read as a second Contacts row.
     Person clusters were also already rejected on the ops + contacts rows
     (two-people, handshake, people-group, stage-flow, profile silhouette) —
     don't resuggest those exact forms. Hive and ring shapes stay clear of
     everything and are the safest ground here.

     Hexagons are regular pointy-top cells; each neighbour reuses the exact
     vertex coordinates of the cell it touches, so the comb closes with no
     hairline gap at any zoom. Don't "tidy" those decimals.

     SETTLED 2026-07-19: Ben picked the channel hash, which is now the live
     glyph in src/ui/Icons.tsx — it is deliberately NOT repeated here. What
     stays below is the honeycomb he asked to keep, plus the two-people glyph it
     replaced so the change is reversible from the chooser. Eight others were
     dropped and are logged in src/docs/icon-rejection-history.md. */
  team: [
    { id: "hive-comb", name: "Honeycomb", size: 18, inner: '<path d="M9 3.1L11.86 4.75L11.86 8.05L9 9.7L6.14 8.05L6.14 4.75Z"/><path d="M6.14 8.05L9 9.7L9 13L6.14 14.65L3.28 13L3.28 9.7Z"/><path d="M11.86 8.05L14.72 9.7L14.72 13L11.86 14.65L9 13L9 9.7Z"/>' },
    { id: "two-people-prev", name: "Two people (previous)", size: 18, inner: '<circle cx="6.8" cy="6.4" r="2.5"/><path d="M2 15c0-2.6 2.1-4.3 4.8-4.3S11.6 12.4 11.6 15"/><circle cx="12.5" cy="5.4" r="1.9"/><path d="M12.2 10.8c2.1.2 3.7 1.9 3.7 4.2"/>' },
  ],

  /* INQUIRIES (funnel) — commercial threads. Style anchors: funnel,
     pipeline, speech bubble, conversation thread. Inspiration: bold
     handshake silhouette (clean two-hand exchange). Avoid quote-with-$ /
     sales-pipe / deal-balance / threads-list / tag-arrow (rejected
     2026-05-07). */
  funnel: [
    { id: "bolt-outline", name: "Bolt outline", size: 18, inner: '<path d="M13 2L5 10L9 10L7 16L15 8L11 8Z"/>' },
    { id: "bolt-slim", name: "Bolt slim", size: 18, inner: '<path d="M11 1L6 10L9 10L8 17L13 7L10 7Z"/>' },
    { id: "speed-chevrons", name: "Speed chevrons", size: 18, inner: '<path d="M2 4L6 9L2 14"/><path d="M7 4L11 9L7 14"/><path d="M12 4L16 9L12 14"/>' },
    { id: "funnel", name: "Funnel (current)", size: 18, inner: '<path d="M2 3L16 3L10.5 10v5h-3V10z"/>' },
    { id: "pipeline-3stage", name: "Pipeline 3-stage", size: 18, inner: '<rect x="1" y="5" width="4" height="9" rx="0.5"/><rect x="7" y="6.5" width="4" height="6" rx="0.5"/><rect x="13" y="8" width="4" height="3" rx="0.5"/>' },
    { id: "speech-bubble", name: "Speech bubble", size: 18, inner: '<path d="M2 4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H7l-4 3v-3a1 1 0 0 1-1-1z"/>' },
    { id: "conversation-thread", name: "Conversation thread", size: 18, inner: '<path d="M2 3a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H5L3 9V7a1 1 0 0 1-1-1z"/><path d="M11 7a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-2l-2 2v-2a1 1 0 0 1-1-1z"/>' },
  ],

  /* OPPORTUNITIES (agents) — potential deals / leads. Style anchor:
     trend-up arrow. Avoid bullseyes / magnets / sparkles / spotlights /
     hot-lead-flames / open-doors / capture-funnels / match-diamonds
     (rejected 2026-05-07). */
  agents: [
    { id: "lightbulb", name: "Lightbulb", size: 18, inner: '<path d="M5 7a4 4 0 0 1 8 0c0 2-1 3.5-2 4.5h-4C6 10.5 5 9 5 7z"/><path d="M7 13.5h4M7.5 15h3"/>' },
    { id: "trend-up", name: "Trend up", size: 18, inner: '<path d="M2 13L7 8L10 11L16 4"/><path d="M12 4h4v4"/>' },
  ],

  /* APPOINTMENTS (cal) — scheduled time. Style anchors: calendar block,
     clock, calendar+check. Avoid day-square / watch / schedule-rows /
     diary / agenda-dots / calendar-dot / month-grid (rejected
     2026-05-07). */
  cal: [
    { id: "calendar", name: "Calendar (current)", size: 18, inner: '<rect x="2" y="3" width="14" height="13" rx="2"/><path d="M2 7h14M6 1v3M12 1v3"/>' },
    { id: "clock", name: "Clock", size: 18, inner: '<circle cx="9" cy="9" r="7"/><path d="M9 5v4l3 2"/>' },
    { id: "calendar-check", name: "Calendar + check", size: 18, inner: '<rect x="2" y="3" width="14" height="13" rx="2"/><path d="M2 7h14M6 1v3M12 1v3"/><path d="M6 11l2 2 4-4"/>' },
    { id: "hourglass", name: "Hourglass", size: 18, inner: '<path d="M5 2h8v3l-4 4l4 4v3H5v-3l4-4l-4-4z"/>' },
    { id: "clock-arrow", name: "Clock + arrow", size: 18, inner: '<circle cx="9" cy="9" r="6"/><path d="M9 5v4l3 1.5"/><path d="M14 4l1-2.5h-2.5"/><path d="M14.5 1.5a7 7 0 0 1 1.5 5"/>' },
  ],

  /* CONTACTS — people. Style anchors: person bust, two heads, profile
     silhouette, people group. Avoid ID-card / people-row / photo-card /
     vcard / phone-person (rejected 2026-05-07). */
  contacts: [
    { id: "person-bust", name: "Person bust (current)", size: 18, inner: '<circle cx="9" cy="6.5" r="3"/><path d="M2.5 16c0-3 2.8-5 6.5-5s6.5 2 6.5 5"/>' },
    { id: "two-heads", name: "Two heads", size: 18, inner: '<circle cx="6" cy="7" r="2.5"/><circle cx="13" cy="8" r="2"/><path d="M2 16a4 4 0 0 1 8 0M9 14a3 3 0 0 1 6 0"/>' },
    { id: "address-book", name: "Address book", size: 18, inner: '<rect x="3" y="2" width="11" height="14" rx="1"/><circle cx="8.5" cy="7.5" r="2"/><path d="M5.5 13a3 3 0 0 1 6 0M14 5h1.5M14 9h1.5M14 13h1.5"/>' },
    { id: "person-card", name: "Person card", size: 18, inner: '<rect x="2" y="3" width="14" height="12" rx="1"/><circle cx="6.5" cy="8" r="2.2"/><path d="M3.5 14a3 3 0 0 1 6 0M11 8h3.5M11 11h2.5"/>' },
  ],

  /* MOVEMENTS (orders) — physical motion of stones. Style anchors: two
     arrows, route+pins. Avoid conveyor / package-transit / globe-route
     (rejected 2026-05-07). */
  orders: [
    { id: "two-arrows", name: "Two arrows (current)", inner: '<path d="M2 5h10M9.5 2.5L12 5l-2.5 2.5"/><path d="M14 11H4M6.5 8.5L4 11l2.5 2.5"/>' },
    { id: "truck", name: "Truck", inner: '<rect x="1" y="6" width="8" height="6" rx="0.5"/><path d="M9 8h3l2 2v2H9z"/><circle cx="4" cy="13" r="1"/><circle cx="12" cy="13" r="1"/>' },
    { id: "box-drop", name: "Box drop", inner: '<path d="M2 6l6-3 6 3v6l-6 3-6-3z"/><path d="M2 6l6 3 6-3M8 9v6"/>' },
    { id: "route-pins", name: "Route + pins", inner: '<circle cx="3" cy="3" r="1.5"/><circle cx="13" cy="13" r="1.5"/><path d="M3 4.5v3a3 3 0 0 0 3 3h4a3 3 0 0 1 3 3" stroke-dasharray="2 1.5"/>' },
    { id: "box-arrow", name: "Box + arrow", inner: '<rect x="1.5" y="4" width="8" height="8" rx="0.5"/><path d="M11 8h4M13 6l2 2-2 2"/>' },
  ],

  /* STOCK (inventory) — storage. Style anchor: stacked layers. Avoid
     warehouses / pallets / shelves / vault-doors / storage-bins /
     cargo-containers / single-crates (rejected 2026-05-07). */
  inventory: [
    { id: "three-boxes", name: "Three boxes (current)", inner: '<rect x="2" y="8" width="5" height="5.5" rx="0.5"/><rect x="9" y="8" width="5" height="5.5" rx="0.5"/><rect x="5.5" y="2" width="5" height="5.5" rx="0.5"/>' },
    { id: "cube-3d", name: "3D cube", inner: '<path d="M2 5l6-3 6 3v6l-6 3-6-3z"/><path d="M2 5l6 3 6-3M8 8v7"/>' },
    { id: "stacked-layers", name: "Stacked layers", inner: '<path d="M2 4l6-2 6 2-6 2zM2 8l6 2 6-2M2 12l6 2 6-2"/>' },
    { id: "box-pile", name: "Box pile", inner: '<rect x="2" y="9" width="4.5" height="5"/><rect x="6.5" y="9" width="4.5" height="5"/><rect x="11" y="9" width="4.5" height="5"/><rect x="4" y="4" width="4.5" height="5"/><rect x="9" y="4" width="4.5" height="5"/>' },
  ],

  /* DIAMONDS — diamond stones (round brilliant focus). Style: classic
     top-view round brilliant with octagonal table + kite + star facets,
     bold outline. Inspiration: heavy-stroke top-view diamond with
     multiple internal facet lines. Avoid simple rhombuses-only — Ben
     wants visible facets. Avoid brilliant-top (current), asscher-octagon,
     round+table-star, double-brilliant, diamond+sparkle, single-brilliant
     (rejected 2026-05-07). */
  diamond: [
    { id: "ref-round-brilliant", name: "Reference round brilliant", size: 18, inner: '<image href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAAACXBIWXMAAAPoAAAD6AG1e1JrAAABtUlEQVR42u2cyRHDMAwD2X/TTgm5eIDg7ky+kY2lxpSVKAIAAAAAAAAAAAAA6nmEPoSOjNuh28l4DD+Ejoj80Lffw8oLd5zF8hd64TnGlL0wC1wfZmvuyamzWHcvnwx6qQVtlfDrYO59f4uErEFcF1ulEqq+3G2FW/K9lWYnH8QTBSUVfgh0Ql1FhYDm8VNycw+/+hr+zm/igaWyCKtuLNI7lK0Csq6jrNOqbOMcBJS3uZ0rx1gkoHWNUbGwURfwqO38dbzACtFZIPN21HmTe829uf7CYFVhvRvs2s9S2gvrmwHZjBGQ4LwhI7sv7LQzForhV2xRblgHSIVfMRM2CJDs5rYKsAh/8yxY88Dt7Iyo/iMSrKo/e6FG+OYSMlbygQDCXylB+h3PlIRpAeEqQE3CqerP+k9BZ/Vb/3N+WoLcxgoCDoX/r4TK6j93esqve8pU/7AEql/gpyCZ1c/BTQ0COKhpOCDCHwyJ8IfDQkChBMIXl0D4DRIIX3QWEP7gLCD8YQkIGJBA+CISCP/6QXpIIHzOKUUC4a96ZwTTZ/KAyOF4oHHaFSw9dQsAAAAAAAAAYAsv/6uI6Fi/svAAAAAASUVORK5CYII=" x="0" y="0" width="18" height="18" preserveAspectRatio="xMidYMid meet"/>' },
    { id: "trace-round-brilliant", name: "Trace round brilliant", size: 18, inner: '<path d="M3 4L15 4L17 7L9 16L1 7Z"/><path d="M1 7L17 7"/><path d="M3 4L5 7M15 4L13 7"/><path d="M1 7L9 16L17 7"/><path d="M5 7L9 16L13 7"/>' },
    { id: "kite-cut", name: "Kite cut", inner: '<path d="M8 2L13 6L8 14L3 6z"/><path d="M3 6h10"/>' },
    { id: "octagonal-brilliant", name: "Octagonal brilliant", inner: '<path d="M5 2h6L14 5v6L11 14H5L2 11V5z"/><path d="M5 5h6v6H5z"/><path d="M5 2L5 5L2 5M11 2L11 5L14 5M5 14L5 11L2 11M11 14L11 11L14 11"/>' },
  ],

  /* SINGLES — ONE identifiable stone (vs parcels = many). Keepers keep
     simple geometric form. Avoid loupes / solitaire-rings / tweezers /
     stone-with-cert / 1-in-circle / stone-on-tray / round-brilliant-solo
     / filled-solo-brilliant (rejected 2026-05-07). */
  single: [
    { id: "stone-pedestal", name: "Stone on pedestal", size: 18, inner: '<path d="M9 3L14 8L9 13L4 8z"/><rect x="3" y="13" width="12" height="2"/><path d="M5 15L4 17M13 15L14 17"/>' },
    { id: "stone-frame", name: "Stone framed", size: 18, inner: '<rect x="2" y="2" width="14" height="14"/><rect x="3.5" y="3.5" width="11" height="11"/><path d="M9 6L13 10L9 14L5 10z"/>' },
    { id: "stone-arrow-to", name: "Stone (this one)", size: 18, inner: '<path d="M11 4L16 9L11 14L6 9z"/><path d="M2 9h4"/><path d="M5 7l2 2-2 2"/>' },
    { id: "stone-shine", name: "Stone + shine", size: 18, inner: '<path d="M8 6L13 11L8 16L3 11z"/><path d="M14 1L14.5 3L16 3.5L14.5 4L14 6L13.5 4L12 3.5L13.5 3z"/>' },
    { id: "stone-highlight", name: "Stone highlight", size: 18, inner: '<circle cx="9" cy="9" r="7"/><path d="M9 5L13 9L9 13L5 9z"/>' },
    { id: "single-kite", name: "Single kite (current)", inner: '<path d="M8 2L13 6 8 14 3 6z"/><path d="M3 6h10"/><path d="M8 2l2.5 4M8 2l-2.5 4"/>' },
  ],

  /* PARCELS — MANY small stones grouped. Keepers: pouch, bag of stones.
     Avoid clusters-of-N-circles, dot-grids, three-rhombi, drawstring,
     box-of-stones, palm, sack, tray (rejected 2026-05-07). */
  parcel: [
    { id: "dia-paper", name: "Diamond paper", size: 18, inner: '<path d="M3 4L15 4L13 14L5 14z"/><path d="M3.5 7L14.5 7"/><path d="M4 10L14 10"/>' },
    { id: "dia-paper-open", name: "Diamond paper open", size: 18, inner: '<path d="M3 4L15 4L13 14L5 14z"/><path d="M3.5 7L14.5 7"/><circle cx="7" cy="10" r="0.8" fill="currentColor"/><circle cx="10" cy="11" r="0.8" fill="currentColor"/><circle cx="11" cy="9" r="0.6" fill="currentColor"/>' },
    { id: "cloth-knot", name: "Cloth knot bundle", size: 18, inner: '<path d="M5 5L9 1L13 5L13 14L5 14z"/><path d="M7 3.5L11 3.5"/><circle cx="7" cy="9" r="0.6" fill="currentColor"/><circle cx="10" cy="11" r="0.6" fill="currentColor"/><circle cx="9" cy="8" r="0.5" fill="currentColor"/>' },
    { id: "paper-with-tag", name: "Paper with tag", size: 18, inner: '<path d="M3 4L13 4L11 14L5 14z"/><path d="M13 4L16 7L14 9z"/><circle cx="14.5" cy="6.5" r="0.5"/>' },
    { id: "roll-wrap", name: "Roll wrap", size: 18, inner: '<rect x="3" y="6" width="12" height="6" rx="3"/><path d="M9 6L9 12"/><circle cx="6" cy="9" r="0.5" fill="currentColor"/><circle cx="12" cy="9" r="0.5" fill="currentColor"/>' },
    { id: "stones-stacked", name: "Stones stacked", size: 18, inner: '<ellipse cx="9" cy="4" rx="6" ry="1.6"/><path d="M3 4v3c0 .9 2.7 1.6 6 1.6s6-.7 6-1.6V4"/><path d="M3 8v3c0 .9 2.7 1.6 6 1.6s6-.7 6-1.6V8"/><path d="M3 12v2c0 .9 2.7 1.6 6 1.6s6-.7 6-1.6v-2"/>' },
    { id: "open-pouch", name: "Open pouch", size: 18, inner: '<path d="M4 5C4 3.5 5.5 3 8 3s4 .5 4 2"/><path d="M3 5h12L13 14H5z"/><circle cx="7" cy="9" r="1" fill="currentColor"/><circle cx="10.5" cy="10" r="1" fill="currentColor"/><circle cx="9" cy="11.5" r="0.7" fill="currentColor"/>' },
    { id: "pouch", name: "Pouch (current)", inner: '<path d="M4 3c0 0 1-1.5 4-1.5s4 1.5 4 1.5"/><path d="M4 3v8c0 1.5 1 3 4 3s4-1.5 4-3V3"/><path d="M4 6c0 0 1 1 4 1s4-1 4-1"/>' },
    { id: "bag-of-stones", name: "Bag of stones", inner: '<path d="M4 4c0-1 2-2 4-2s4 1 4 2L13.5 14h-11z"/><circle cx="6" cy="9" r="1" fill="currentColor"/><circle cx="9.5" cy="11" r="1" fill="currentColor"/><circle cx="7" cy="11.5" r="0.7" fill="currentColor"/>' },
    { id: "tied-bundle", name: "Tied bundle", inner: '<path d="M4 5L3 14h10l-1-9"/><path d="M4 5L8 3L12 5"/><path d="M8 3v-1.5"/><path d="M5 5L11 5"/>' },
  ],

  /* LAB-GROWN — synthetic stones. Style anchor: leaf flask. Avoid atom /
     crystal-in-flask / lightning-crystal / DNA-helix / microscope
     (rejected 2026-05-07). */
  lab: [
    { id: "leaf-flask", name: "Leaf flask (current)", inner: '<path d="M3 13Q3 5 12 3Q13 12 5 13z"/><path d="M3 13L12 3"/>' },
    { id: "beaker", name: "Beaker", inner: '<path d="M5 2h6v4l3 8H2l3-8z"/><path d="M4 2h8"/>' },
    { id: "test-tube", name: "Test tube", inner: '<path d="M6 2v8a2 2 0 0 0 4 0V2"/><path d="M5 2h6"/><circle cx="8" cy="8" r="0.7" fill="currentColor"/>' },
    { id: "flask", name: "Flask", inner: '<path d="M6 2v5L3 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1L10 7V2"/><path d="M5 2h6"/>' },
  ],

  /* GEMS — colored precious stones. Inspiration: emerald-cut step
     facets, bold outline, no fill. Style anchors: hexagon, emerald cut.
     Avoid filled silhouettes (pear/heart/cushion/marquise filled),
     octagonal-step, crystal-cluster, halo-cluster (rejected 2026-05-07). */
  gem: [
    { id: "ref-emerald-cut", name: "Reference emerald cut", size: 18, inner: '<image href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAAACXBIWXMAAAPoAAAD6AG1e1JrAAABeUlEQVR42u3dUY7DMAgFQN//0u0R2sSJzcOD1M9VgclGslcLYwghhBCidXwCPpoP4ezmt0P4BH+Oab7cNj/51X8rj3jtyG9BcaMwwOiA8G/yOwv89d2xCFeSrgZw9RUV3fwrjVj99Eci3E1yR2FPPCSlEGaSW13U03luR3giqZTTbkmEFYUBePEoX/3Op/whbabQyhdvMafkxBvIVremqYW0BZgtMPn1WQqg+98DogCePDNUOZxFAsz8zO6LOQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADwn/KBwwZvAVSfNnI3v9IAKSNfZnI0L2iYFxS/F+BIgMp4kZPVu0xNjF3y0GFw6+p6DW59Kc+RiFBlbGVs82cTND19M4L9ARsRKq8wabvGpMrw07Y7ZNIn57Zovj1iNunZpNftwi4+NB+Cpc42akPQfCGEEEKIevEFrCtDPBK3YigAAAAASUVORK5CYII=" x="0" y="0" width="18" height="18" preserveAspectRatio="xMidYMid meet"/>' },
    { id: "trace-emerald-cut", name: "Trace emerald cut", size: 18, inner: '<path d="M4 2L14 2L16 4L16 14L14 16L4 16L2 14L2 4Z"/><path d="M5 4L13 4L14 5L14 13L13 14L5 14L4 13L4 5Z"/><path d="M4 2L5 4M14 2L13 4M16 4L14 5M16 14L14 13M14 16L13 14M4 16L5 14M2 14L4 13M2 4L4 5"/>' },
    { id: "hexagon", name: "Hexagon (current)", inner: '<path d="M4.5 2L2 4.5v7L4.5 14h7l2.5-2.5v-7L11.5 2z"/><path d="M4.5 2l2 2.5h3l2-2.5"/><path d="M4.5 14l2-2.5h3l2 2.5"/><path d="M2 4.5l4.5 2v3L2 11.5"/><path d="M14 4.5l-4.5 2v3l4.5 2"/>' },
    { id: "emerald-cut", name: "Emerald cut", inner: '<path d="M5 2h6l3 3v6l-3 3H5l-3-3V5z"/><path d="M5 5h6v6H5z"/>' },
  ],

  /* PRODUCTION — workshop / making jewelry. Style anchors: 3-bar kanban,
     factory. Avoid hand-tools (hammer / anvil / pliers / wrench / torch),
     conveyor-with-box, single-cog, workshop-bench (rejected 2026-05-07). */
  production: [
    { id: "kanban-3bars", name: "3 bars kanban (current)", inner: '<rect x="2" y="3" width="3" height="10" rx="0.5"/><rect x="6.5" y="3" width="3" height="10" rx="0.5"/><rect x="11" y="3" width="3" height="10" rx="0.5"/><path d="M2.5 5.5h2M7 7.5h2M11.5 6.5h2"/>' },
    { id: "factory", name: "Factory", inner: '<path d="M2 14V8l4 2V8l4 2V6l4 8z"/>' },
  ],

  /* DOCUMENTS — paper records. Style anchors: clipboard, page corner,
     folder, page stack, page lines. Avoid receipts / open-books /
     file-tabs / stamped-docs / two-pages (rejected 2026-05-07). */
  docs: [
    { id: "clipboard", name: "Clipboard (current)", inner: '<rect x="2.5" y="1.5" width="11" height="13" rx="1.5"/><path d="M5 5h6M5 8h6M5 11h3"/><path d="M11 10l1.5 1.5L11 13"/>' },
    { id: "page-corner", name: "Page corner", inner: '<path d="M3 2h7l4 4v8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z"/><path d="M10 2v4h4"/>' },
    { id: "folder", name: "Folder", inner: '<path d="M2 5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/>' },
    { id: "page-stack", name: "Page stack", inner: '<rect x="4" y="2" width="9" height="11" rx="0.5"/><path d="M2 4v10a1 1 0 0 0 1 1h8"/>' },
    { id: "page-lines", name: "Page lines", inner: '<rect x="2.5" y="2" width="11" height="12" rx="1"/><path d="M5 5h6M5 8h6M5 11h4"/>' },
  ],

  /* ACCOUNTING — money / ledger / books. Style anchor: ledger book.
     Avoid coins-stack / calculator / scale / spreadsheet / receipt
     (rejected 2026-05-07). */
  accounting: [
    { id: "ledger-book", name: "Ledger book (current)", inner: '<path d="M3 2h10v12H3z"/><path d="M3 5h10"/><path d="M6 2v12"/><path d="M8 8h3M8 10.5h3"/>' },
    { id: "dollar-circle", name: "Dollar circle", inner: '<circle cx="8" cy="8" r="6"/><path d="M10 6c0-1-1-1.5-2-1.5S6 5 6 6s1 1.5 2 1.5s2 .5 2 1.5s-1 1.5-2 1.5s-2-.5-2-1.5M8 3v10"/>' },
    { id: "euro-circle", name: "Euro circle", inner: '<circle cx="8" cy="8" r="6"/><path d="M11 5a3 3 0 0 0-5 1c-.6 1.5-.6 2.5 0 4a3 3 0 0 0 5 1M5 7h4M5 9h4"/>' },
    { id: "abacus", name: "Abacus", inner: '<rect x="2" y="2" width="12" height="12" rx="0.5"/><path d="M2 6h12M2 10h12"/><circle cx="5" cy="4" r="0.8" fill="currentColor"/><circle cx="8" cy="4" r="0.8" fill="currentColor"/><circle cx="6" cy="8" r="0.8" fill="currentColor"/><circle cx="11" cy="8" r="0.8" fill="currentColor"/><circle cx="4" cy="12" r="0.8" fill="currentColor"/><circle cx="12" cy="12" r="0.8" fill="currentColor"/>' },
    { id: "bills-coin", name: "Bills + coin", inner: '<rect x="2" y="6" width="9" height="6" rx="0.5"/><circle cx="6.5" cy="9" r="1.5"/><circle cx="13" cy="11" r="3"/><path d="M11.5 11h3"/>' },
  ],
};
