import type { ReactNode } from "react";

/* ═══ ICONS — all 16×16 line SVGs, each visually distinct ═══ */
/* Renamed from `I` → `icons` during prototype extraction. Styling unchanged. */

export const icons: Record<string, ReactNode> = {
  /* Knowledge Base / help — open book outline. Used by the avatar popup
     and Account → Help row that open the living SPRKS Knowledge Base. */
  knowledgeBase: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M3 2h5a2 2 0 0 1 2 2v10H5a2 2 0 0 1-2-2z"/><path d="M13 2h-3a2 2 0 0 0-2 2v10h3a2 2 0 0 0 2-2z"/></svg>,
  cockpit: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 18 18"><path d="M2 13a7 7 0 0 1 14 0"/><path d="M9 13L13 6"/><circle cx="9" cy="13" r="0.8" fill="currentColor"/></svg>,
  /* History — rewind clock (a clock face with a counter-clockwise
     arrow), reads as "the past / change log" at a glance. Used by the
     admin-only History sidebar entry beside Cockpit. */
  history: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 18 18"><path d="M2.5 9a6.5 6.5 0 1 0 6.5-6.5 7 7 0 0 0-4.9 2L2.5 6"/><path d="M2.5 2.5v3.5h3.5"/><path d="M9 5.5v3.7l2.8 1.6"/></svg>,
  /* Operations — three connected nodes. Symbolizes "team / handoffs"
     for the admin-only Operations sidebar entry that hosts Personas
     dossiers, the Flows swimlane, and Routines management. */
  ops: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 18 18"><circle cx="5" cy="6" r="1.8"/><circle cx="13" cy="6" r="1.8"/><circle cx="9" cy="13" r="1.8"/><path d="M6.5 7L11.5 7M5.5 7.5L8 11.5M12.5 7.5L10 11.5"/></svg>,
  inbox: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M14 10.5 Q14 11.5 13 11.5 L5 11.5 L2 14.5 L2 3.5 Q2 2.5 3 2.5 L13 2.5 Q14 2.5 14 3.5 Z"/></svg>,
  jobs: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 18 18"><path d="M2 6a1.5 1.5 0 0 1 1.5-1.5h3L8 6h6.5A1.5 1.5 0 0 1 16 7.5v6A1.5 1.5 0 0 1 14.5 15h-11A1.5 1.5 0 0 1 2 13.5z"/></svg>,
  deals: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M2 4.5 L14 4.5 L14 7 Q12.5 7 12.5 8 Q12.5 9 14 9 L14 11.5 L2 11.5 L2 9 Q3.5 9 3.5 8 Q3.5 7 2 7 Z"/><path d="M5.5 8 L7 9.5 L10.5 6.5"/></svg>,
  /* Funnel — used by Inquiries (sf-pipe). Symmetric stem, single closed
     path. Replaces the legacy `deals` ticket-with-check for that nav row;
     `deals` is kept for the Deals manual-concept references. */
  funnel: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M2 3 L14 3 L9.5 7.5 L9.5 13.5 L6.5 13.5 L6.5 7.5 Z"/></svg>,
  /* Handshake — the Mazal deal-sealing grip. Signature icon of the
     Deals screen (fullscreen focus mode). Two diagonal forearms
     (with cuff ticks) meeting at a central clasp; the small + in
     the middle reads as interlocked fingers. Same 16×16 stroke
     grid as the rest of the set. */
  handshake: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M1 10 L5 10 L7 8"/><path d="M2 9 L2 11"/><path d="M15 6 L11 6 L9 8"/><path d="M14 5 L14 7"/><path d="M7 8 L9 8"/><path d="M8 7 L8 9"/></svg>,
  cal: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 18 18"><rect x="2" y="3" width="14" height="13" rx="2"/><path d="M2 7h14"/><path d="M6 1v3"/><path d="M12 1v3"/></svg>,
  contacts: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 18 18"><circle cx="9" cy="6.5" r="3"/><path d="M2.5 16c0-3 2.8-5 6.5-5s6.5 2 6.5 5"/></svg>,
  /* Team — the plural of `contacts`: one person in front, a smaller second
     behind. Reads "people, plural" instantly; sits next to Contacts in the
     Desk group. Same 18px stroke grid. */
  /* Team — the internal floor: channels, teammate DMs, the approval queue.
     The channel hash, chosen by Ben 2026-07-19 over nine alternatives judged in
     the real menu. Three reasons it beat the people-shapes:

       · Ben's own: the Team floor holds HUMANS AND AI AGENTS, so any glyph made
         of little people quietly lies about who's in the room. A hash is neutral
         about that — it names the space, not its occupants. (Same reason the
         section keeps the name "Team" rather than "People".)
       · It collides with nothing. `contacts` is a person bust two rows down and
         `ops` is already a linked trio, so a person OR a network glyph here
         reads as a duplicate of a neighbour.
       · It stays legible at 18px, where the thinner clusters mush together.

     Honeycomb and the previous two-people glyph are both kept in
     src/data/icon-alternatives.ts and can be switched to live from
     Settings → Systems → Icons. */
  team: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 18 18"><path d="M6.8 3.2L5.4 14.8M12.2 3.2L10.8 14.8M3.4 6.9H15.1M2.9 11.1H14.6"/></svg>,
  settings: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" viewBox="0 0 18 18"><circle cx="5" cy="5" r="2"/><path d="M7 5h9"/><circle cx="13" cy="10" r="2"/><path d="M2 10h9"/><circle cx="7" cy="15" r="2"/><path d="M9 15h7"/></svg>,
  dash: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1"/><rect x="9" y="1.5" width="5.5" height="5.5" rx="1"/><rect x="1.5" y="9" width="5.5" height="5.5" rx="1"/><rect x="9" y="9" width="5.5" height="5.5" rx="1"/></svg>,
  single: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M8 2L13 6 8 14 3 6z"/><path d="M3 6h10"/><path d="M8 2l2.5 4M8 2l-2.5 4"/></svg>,
  couple: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M5.5 3L9 6 5.5 12 2 6z"/><path d="M10.5 4L14 7 10.5 13 7 7z"/></svg>,
  layout: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M8 1.5L11.5 5 8 11 4.5 5z"/><circle cx="3" cy="12" r="1.8"/><circle cx="13" cy="12" r="1.8"/></svg>,
  parcel: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M4 3c0 0 1-1.5 4-1.5s4 1.5 4 1.5"/><path d="M4 3v8c0 1.5 1 3 4 3s4-1.5 4-3V3"/><path d="M4 6c0 0 1 1 4 1s4-1 4-1"/></svg>,
  diamond: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M3 6l5 8 5-8"/><path d="M3 6l2-4h6l2 4"/><path d="M3 6h10"/></svg>,
  lab: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M3 13Q3 5 12 3Q13 12 5 13z"/><path d="M3 13L12 3"/></svg>,
  gem: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M5 2h6l3 3v6l-3 3H5l-3-3V5z"/><path d="M5 5h6v6H5z"/></svg>,
  jewels: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" viewBox="0 0 16 16"><ellipse cx="8" cy="11" rx="5" ry="3.5"/><path d="M6 7.5L8 3l2 4.5"/></svg>,
  mountings: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" viewBox="0 0 16 16"><ellipse cx="8" cy="11" rx="5" ry="3.5"/><path d="M5 8l1-2M11 8l-1-2"/><path d="M6 6h4" strokeDasharray="1.5 1.5"/></svg>,
  /* Watches icon — round case with lugs + hands at 10:10 (classic watch-
     photography pose). Matches the 16×16 stroke style of jewels/mountings. */
  watches: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><circle cx="8" cy="8" r="4"/><path d="M8 8V5.5M8 8l2 1"/><path d="M6 4l.5-2h3L10 4"/><path d="M6 12l.5 2h3L10 12"/></svg>,
  findings: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" viewBox="0 0 16 16"><circle cx="5" cy="8" r="2.5"/><circle cx="11" cy="8" r="2.5"/><path d="M7.5 8h1"/></svg>,
  materials: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M2 5.5l6-3.5 6 3.5v5l-6 3.5-6-3.5z"/><path d="M2 5.5l6 3.5 6-3.5M8 9v7"/></svg>,
  metals: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="4" rx="1"/><rect x="4" y="9" width="8" height="4" rx="1"/></svg>,
  collection: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><rect x="2" y="4" width="12" height="10" rx="1.5"/><path d="M4 2h8M5 4V2M11 4V2"/><path d="M5 8h6M5 11h4"/></svg>,
  /* Atelier files — a folder with an up-arrow (files filed up to Drive).
     Used by the OJ "Atelier files" nav leaf (oj-atelier-files). */
  atelierFiles: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3L8 4.5h4.5A1.5 1.5 0 0 1 14 6v6.5A1.5 1.5 0 0 1 12.5 14h-9A1.5 1.5 0 0 1 2 12.5z"/><path d="M8 11.5V7.5M6 9.3l2-2 2 2"/></svg>,
  /* Production — three-column kanban bars (multi-stage workshop pipeline).
     Reads as "stages / lanes" without leaning on one specific tool. */
  production: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><rect x="2" y="3" width="3" height="10" rx="0.5"/><rect x="6.5" y="3" width="3" height="10" rx="0.5"/><rect x="11" y="3" width="3" height="10" rx="0.5"/><path d="M2.5 5.5h2M7 7.5h2M11.5 6.5h2"/></svg>,
  /* Work Orders — clipboard with a checkmark (atomic counter task).
     Distinct from production; reads as "task to complete." Used by
     oj-wo + gd-wo so the two retail counter entries match. */
  workorders: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><rect x="3" y="3" width="10" height="11" rx="1"/><path d="M6.5 3v-1.5h3v1.5"/><path d="M5.5 8l1 1 2-2"/><path d="M9.5 8.5h2"/><path d="M5.5 11h6"/></svg>,
  auction: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M9 3l4 4-6 6-4-4z"/><path d="M2 14l2-2"/><path d="M10 2l2 2"/><path d="M12 12h2v2"/></svg>,
  /* Orders icon — two horizontal arrows going in opposite directions.
     Visually communicates in/out / bidirectional movement. Top arrow
     points right (outbound), bottom arrow points left (inbound). */
  orders: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M2 5h10"/><path d="M9.5 2.5L12 5 9.5 7.5"/><path d="M14 11H4"/><path d="M6.5 8.5L4 11l2.5 2.5"/></svg>,
  /* Documents icon — clipboard/paper with lines. Used for the Documents
     section (invoices, slips, work orders, etc.). */
  docs: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><rect x="2.5" y="1.5" width="11" height="13" rx="1.5"/><path d="M5 5h6M5 8h6M5 11h3"/><path d="M11 10l1.5 1.5L11 13" strokeWidth="1.5"/></svg>,
  globe: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c-2 2-2 10 0 12M8 2c2 2 2 10 0 12"/></svg>,
  inventory: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M2 6h12v8H2z"/><path d="M2 6l2-3h8l2 3"/><path d="M6.5 6v2.5h3V6"/></svg>,
  shop: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M2 7l1-5h10l1 5"/><path d="M2 7v7h12V7"/><path d="M6 14v-4h4v4"/><path d="M4 7v-.5M8 7v-.5M12 7v-.5"/></svg>,
  agents: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 18 18"><path d="M2 13L7 8L10 11L16 4"/><path d="M12 4h4v4"/></svg>,
  desk: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 18 18"><rect x="2" y="5" width="14" height="10" rx="2"/><path d="M6 5V3.5A1.5 1.5 0 0 1 7.5 2h3A1.5 1.5 0 0 1 12 3.5V5"/><path d="M2 9h14"/></svg>,
  salesfloor: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 18 18"><path d="M2 14l3.5-3 3 2.5 4-5L16 11"/><path d="M2 14h14"/><circle cx="16" cy="11" r="1.3" fill="currentColor" stroke="none"/></svg>,
  ai: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M8 2l1.5 4.5L14 8l-4.5 1.5L8 14l-1.5-4.5L2 8l4.5-1.5z"/></svg>,
  search: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg>,
  plus: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" viewBox="0 0 14 14"><path d="M7 2v10M2 7h10"/></svg>,
  chev: <svg width="10" height="10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 10 10"><path d="M2.5 3.5L5 6l2.5-2.5"/></svg>,
  mail: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 14 14"><rect x="1" y="2.5" width="12" height="9" rx="1.5"/><path d="M1 4l6 4 6-4"/></svg>,
  wa: <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" aria-hidden="true"><path d="M2 12l1-3a5 5 0 1 1 2 2l-3 1z"/></svg>,
  web: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5"/><path d="M2 7h10"/></svg>,
  /* Plain chat bubble — generic messaging glyph (rounded speech bubble +
     tail + two text lines). The set had only WhatsApp's bubble + a globe, so
     web-chat / Instagram / live-chat had no neutral icon. Inbox channel
     filter "Chat" segment (2026-06-08). */
  chat: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h9A1.5 1.5 0 0 1 14 4.5v5A1.5 1.5 0 0 1 12.5 11H6.5L3.5 13.5V11A1.5 1.5 0 0 1 2 9.5z"/><path d="M5 6.4h6M5 8.4h4"/></svg>,
  bot: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" viewBox="0 0 14 14"><rect x="2" y="4" width="10" height="7" rx="2"/><circle cx="5" cy="7.5" r="1"/><circle cx="9" cy="7.5" r="1"/><path d="M7 1v3"/></svg>,
  sun: <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 12 12"><circle cx="6" cy="6" r="2.2"/><path d="M6 1v1.2M6 9.8V11M1 6h1.2M9.8 6H11M2.5 2.5l.85.85M8.65 8.65l.85.85M2.5 9.5l.85-.85M8.65 3.35l.85-.85"/></svg>,
  moon: <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 12 12"><path d="M10.17 6.49A4.2 4.2 0 1 1 5.51 1.83 3.3 3.3 0 0 0 10.17 6.49z"/></svg>,
  /* Auto / system-theme glyph — half-sun half-moon (dark left half filled,
     light right half outlined). Used by the sidebar appearance button when
     themeMode==="auto" to visually distinguish Auto from Light + Dark. */
  systemTheme: <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 12 12"><circle cx="6" cy="6" r="4.2"/><path d="M6 1.8a4.2 4.2 0 0 0 0 8.4z" fill="currentColor" stroke="none"/><path d="M6 1.8v8.4"/></svg>,
  /* Accounting module icons — 16×16 line, same style as above */
  accounting: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M3 2h10v12H3z"/><path d="M3 5h10"/><path d="M6 2v12"/><path d="M8 8h3M8 10.5h3"/></svg>,
  bank: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M2 6l6-4 6 4"/><path d="M3 6v6M6.5 6v6M9.5 6v6M13 6v6"/><path d="M2 12h12"/><path d="M1 14h14"/></svg>,
  cash: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><rect x="1.5" y="4" width="13" height="8" rx="1.5"/><circle cx="8" cy="8" r="2"/><path d="M4 4v0M12 4v0M4 12v0M12 12v0"/></svg>,
  crypto: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><circle cx="5.5" cy="8" r="3"/><circle cx="10.5" cy="8" r="3"/></svg>,
  journal: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M8 3v10"/><path d="M4 6h8"/><path d="M5 8.5v3M7 8.5v3"/><path d="M9 8.5v3M11 8.5v3"/></svg>,
  recon: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M2 6h5M9 6h5"/><path d="M5 4l2 2-2 2"/><path d="M11 4l-2 2 2 2"/><path d="M2 10h5M9 10h5"/></svg>,
  reports: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M2 14h12"/><path d="M4.5 14V9.5"/><path d="M8 14V5"/><path d="M11.5 14V7.5"/></svg>,
  /* Gold accounts — a cast ingot/bar, distinct from the crypto double-coin */
  gold: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M3 11h10l-1.4-3.5H4.4z"/><path d="M4.4 7.5l1-1.5h5.2l1 1.5"/><path d="M6.2 9.2h3.6"/></svg>,
  starOutline: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 14 14"><path d="M7 1.5l1.76 3.57 3.94.57-2.85 2.78.67 3.93L7 10.42 3.48 12.35l.67-3.93L1.3 5.64l3.94-.57z"/></svg>,
  /* Map-pin teardrop — matches the 📍 marker Feedback Pins drops on screen. */
  pin: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M8 14.5c-2.5-3-4.5-5.3-4.5-8a4.5 4.5 0 0 1 9 0c0 2.7-2 5-4.5 8z"/><circle cx="8" cy="6.5" r="1.8"/></svg>,
  starFilled: <svg width="14" height="14" fill="currentColor" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 14 14"><path d="M7 1.5l1.76 3.57 3.94.57-2.85 2.78.67 3.93L7 10.42 3.48 12.35l.67-3.93L1.3 5.64l3.94-.57z"/></svg>,
  /* Small star variants — used as corner badges on avatars/icons in list rows.
     Same path geometry, rendered at 10×10 so the visible glyph is ~10px and
     the surrounding click target (white ring + button) is ~14×14. */
  starOutlineSm: <svg width="10" height="10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 14 14"><path d="M7 1.5l1.76 3.57 3.94.57-2.85 2.78.67 3.93L7 10.42 3.48 12.35l.67-3.93L1.3 5.64l3.94-.57z"/></svg>,
  starFilledSm: <svg width="10" height="10" fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 14 14"><path d="M7 1.5l1.76 3.57 3.94.57-2.85 2.78.67 3.93L7 10.42 3.48 12.35l.67-3.93L1.3 5.64l3.94-.57z"/></svg>,
  /* RFID module icons — added v0.2 for the RFID integration */
  antenna: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M8 9v5"/><circle cx="8" cy="8" r="1.2"/><path d="M5.5 10.5a3.5 3.5 0 0 1 0-5"/><path d="M10.5 10.5a3.5 3.5 0 0 0 0-5"/><path d="M3.5 12.5a6 6 0 0 1 0-9"/><path d="M12.5 12.5a6 6 0 0 0 0-9"/></svg>,
  scale: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><rect x="2" y="10" width="12" height="4" rx="1"/><path d="M2 10V7h12v3"/><path d="M4 7V5M12 7V5"/><path d="M6 12h4"/></svg>,
  /* Equipment — a bench microscope (asset register of machines / instruments /
     tools / security gear). Eyepiece + body tube angled over a stage on a base;
     reads as "lab / workshop instrument" at a glance. Used by the br-equip +
     oj-equip "Equipment" nav leaves. */
  equipment: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M6 2l2 1.5"/><path d="M7 3l-3 5a2.5 2.5 0 0 0 3.5 3.5"/><path d="M6.5 8.5L9 10"/><path d="M4 13.5h8"/><path d="M7 11.5l-1.5 2M10 9.5c1.5 1 1.5 3 0 4"/></svg>,
  nfcCard: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M5 7a3 3 0 0 1 0 2"/><path d="M6.5 5.5a5 5 0 0 1 0 5"/><path d="M8 4a6.5 6.5 0 0 1 0 8"/></svg>,
  towerLight: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><rect x="5" y="2" width="6" height="3" rx="0.5"/><rect x="5" y="5" width="6" height="3"/><rect x="5" y="8" width="6" height="3" rx="0.5"/><path d="M4 12h8"/><path d="M6 14h4"/></svg>,
  bag: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M3 5h10l-1 9H4z"/><path d="M6 5V3a2 2 0 0 1 4 0v2"/><path d="M5 8h6"/></svg>,
  tagReader: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><rect x="1.5" y="5" width="13" height="8" rx="1"/><path d="M1.5 8h13"/><path d="M4 3h8"/><circle cx="8" cy="10.5" r="0.6" fill="currentColor"/><path d="M6 10.5a2 2 0 0 1 4 0"/></svg>,
  userCheck: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 14 14"><circle cx="5.5" cy="4.5" r="2.5"/><path d="M1.5 12.5c0-2 1.8-3.8 4-3.8s4 1.8 4 3.8"/><path d="M9 6.5l1.2 1.2L12.5 5"/></svg>,
  keyboard: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><rect x="1.5" y="4" width="13" height="8" rx="1.5"/><path d="M4 7h.01M6.5 7h.01M9 7h.01M11.5 7h.01M4 9.5h.01M6.5 9.5h3M11.5 9.5h.01"/></svg>,
  sparkles: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M6 2l1 3 3 1-3 1-1 3-1-3-3-1 3-1z"/><path d="M12 9l.6 1.8 1.8.6-1.8.6L12 14l-.6-1.8-1.8-.6 1.8-.6z"/></svg>,
  bug: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><ellipse cx="8" cy="9" rx="3.5" ry="4.5"/><path d="M8 4.5V13"/><path d="M5 3l1.5 1.5M11 3l-1.5 1.5"/><path d="M2 8h2.5M11.5 8H14M2.5 11.5L4.5 11M13.5 11.5L11.5 11M2.5 4.5L4.5 5.5M13.5 4.5L11.5 5.5"/></svg>,
  signout: <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M9 2H3v12h6"/><path d="M7 8h7"/><path d="M11.5 5.5L14 8l-2.5 2.5"/></svg>,
  chevRight: <svg width="10" height="10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 10 10"><path d="M3.5 2l3 3-3 3"/></svg>,
  /* ─── Action icons (delete/archive/cancel/reverse) ────────────────
     Used by `<DangerActionButton>` (src/ui/shared/DangerActionButton.tsx)
     and any row-level "make this go away" affordance.
     Locked 2026-05-14 per src/docs/briefs/delete-archive-pattern.md. */
  /* Archive — inbox tray stacked over a body with a chevron-into-the-slot.
     Reads as "put this away," not "throw out." Distinct silhouette
     from the trash icon. */
  archive: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M2 8.5h12v4.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V8.5z"/><path d="M2.5 5.5h11a.5.5 0 0 1 .5.5v2.5H2V6a.5.5 0 0 1 .5-.5z"/><path d="M6.5 11h3"/></svg>,
  /* Trash — body + slim lid + handle bump + two interior tick lines.
     The two ticks separate it visually from any "container" icon
     (parcel, bag, archive). Reads unambiguously as "remove." */
  trash: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M3.5 5h9l-.75 8.25a1 1 0 0 1-1 .9H5.25a1 1 0 0 1-1-.9z"/><path d="M2 5h12"/><path d="M6 5V3.5a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 .75.75V5"/><path d="M6.5 8v3.5M9.5 8v3.5"/></svg>,
  /* Cancel — open circle with a single diagonal slash (the
     international "no" symbol). Used for state transitions like
     "cancel open WO" or "discard draft." Different from `trash`
     because it changes status rather than removing. */
  cancel: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.5"/><path d="M4.5 11.5l7-7"/></svg>,
  /* Reverse — counter-clockwise loop arrow (undo-style). Posts a
     reversing entry against a locked record (posted journal,
     committed accounting doc). Visually distinct from cancel/delete. */
  reverse: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M3 8a5 5 0 1 0 1.5-3.5"/><path d="M3 3v3h3"/></svg>,
  /* Unarchive — inbox tray with an outbound chevron. Mirror of `archive`
     for the "Show archived" toggle, where the per-row action restores
     instead of archives. */
  unarchive: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 16 16"><path d="M2 8.5h12v4.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V8.5z"/><path d="M2.5 5.5h11a.5.5 0 0 1 .5.5v2.5H2V6a.5.5 0 0 1 .5-.5z"/><path d="M8 11V5.5M5.5 7.5L8 5l2.5 2.5"/></svg>,
};

/* ═══ ChannelIcon — single source of truth for channel rendering ═══
   Locked 2026-06-10 (briefs/captures/2026-06-10-unify-channel-icons.md):
   Mail = blue envelope · WhatsApp = simple green bubble + "WA" tag (the
   plain bubble alone reads as "any chat"; the real brand logo lost) ·
   Chat = slate lined bubble + "Chat" tag. Non-core channels keep their
   own glyphs + short tags. Three placements:
     badge → icon + SHORT tag   (list rows, threads, meta lines)
     word  → icon + FULL word   (pickers, filter chips)
     icon  → bare glyph         (slots that already label the channel)
   Every spelling in the app normalizes here — "email"/"mail",
   "whatsapp"/"wa", "web_chat"/"livechat"/"web"/"chat" — so no surface
   ever prints a raw channel code at the operator again. */

export type ChannelKey =
  | "mail" | "wa" | "chat" | "sms" | "phone" | "instagram" | "voice" | "walk" | "bot";

export const channelMeta: Record<
  ChannelKey,
  { icon: ReactNode; short: string; word: string; tint: string; hex: string }
> = {
  mail: { icon: icons.mail, short: "Mail", word: "Email", tint: "text-blue-700", hex: "#1d4ed8" },
  wa: { icon: icons.wa, short: "WA", word: "WhatsApp", tint: "text-emerald-700", hex: "#047857" },
  chat: { icon: icons.chat, short: "Chat", word: "Chat", tint: "text-slate-600", hex: "#475569" },
  /* SMS rides the same plain bubble as WhatsApp — the tag + tint split them. */
  sms: { icon: icons.wa, short: "SMS", word: "SMS", tint: "text-slate-600", hex: "#64748b" },
  /* Phone-number IDENTITY (a contact handle), not the Call channel —
     ContextPanel Sources + account rows label the number itself. */
  phone: {
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 14 14">
        <path d="M2.5 2.5h2.5l1.2 3-1.2 1.2a7 7 0 0 0 2.3 2.3l1.2-1.2 3 1.2v2.5a1 1 0 0 1-1 1A9 9 0 0 1 1.5 3.5a1 1 0 0 1 1-1z" />
      </svg>
    ),
    short: "Phone", word: "Phone", tint: "text-slate-600", hex: "#64748b",
  },
  /* Instagram DM — camera rounded-square; IG used to render as bot. */
  instagram: {
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 14 14">
        <rect x="2" y="2" width="10" height="10" rx="2.5" />
        <circle cx="7" cy="7" r="2.3" />
        <circle cx="10" cy="4" r="0.6" fill="currentColor" />
      </svg>
    ),
    short: "IG", word: "Instagram", tint: "text-pink-700", hex: "#db2777",
  },
  /* Voice (phone-call conversation) — without its own glyph, voice-
     transcribed threads fell through to "bot" and looked like AI. */
  voice: {
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 14 14">
        <path d="M2.5 2.5h2.5l1.2 3-1.2 1.2a7 7 0 0 0 2.3 2.3l1.2-1.2 3 1.2v2.5a1 1 0 0 1-1 1A9 9 0 0 1 1.5 3.5a1 1 0 0 1 1-1z" />
      </svg>
    ),
    short: "Call", word: "Call", tint: "text-amber-700", hex: "#d97706",
  },
  /* Storefront awning + door — says "walk in", not "person". */
  walk: {
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 14 14">
        <path d="M2 5l1-3h8l1 3" />
        <path d="M2 5v7h10V5" />
        <path d="M6 12V8h2v4" />
        <path d="M2 5h10" />
      </svg>
    ),
    short: "Walk-in", word: "Walk-in", tint: "text-orange-700", hex: "#ea580c",
  },
  bot: { icon: icons.bot, short: "Bot", word: "Bot", tint: "text-gray-600", hex: "#6b7280" },
};

/* Every channel spelling used anywhere in the app → canonical key. */
const CHANNEL_ALIAS: Record<string, ChannelKey> = {
  email: "mail", mail: "mail",
  whatsapp: "wa", wa: "wa",
  web_chat: "chat", livechat: "chat", chat: "chat", web: "chat",
  sms: "sms",
  phone: "phone",
  instagram: "instagram", ig: "instagram",
  voice: "voice", call: "voice",
  in_person: "walk", walk_in: "walk", walk: "walk",
  bot: "bot", ai: "bot", system: "bot",
};

export function channelKeyOf(channel?: string | null): ChannelKey | null {
  return CHANNEL_ALIAS[(channel ?? "").toLowerCase().trim()] ?? null;
}

/** Plain-text word for running copy and toasts — "whatsapp" → "WhatsApp".
    Unknown channels echo back unchanged rather than guessing. */
export function channelWord(channel?: string | null): string {
  const k = channelKeyOf(channel);
  return k ? channelMeta[k].word : (channel ?? "");
}

export function ChannelIcon({
  channel,
  mode = "badge",
  tinted = true,
  className = "",
  title,
}: {
  channel?: string | null;
  mode?: "badge" | "word" | "icon";
  /** false = inherit the parent's text colour (active/dark chip states). */
  tinted?: boolean;
  className?: string;
  /** Override the hover tooltip (defaults to the channel's full word). */
  title?: string;
}) {
  const k = channelKeyOf(channel);
  if (!k) {
    /* Unknown channel — show the raw value honestly, never a wrong icon. */
    const raw = (channel ?? "").trim();
    if (!raw || mode === "icon") return null;
    return (
      <span className={`inline-flex items-center text-[10px] font-bold uppercase tracking-wider text-gray-400 ${className}`}>
        {raw}
      </span>
    );
  }
  const m = channelMeta[k];
  const tintCls = tinted ? m.tint : "";
  if (mode === "icon") {
    return (
      <span
        className={`inline-flex items-center leading-none [&_svg]:w-3.5 [&_svg]:h-3.5 ${tintCls} ${className}`}
        title={title ?? m.word}
        aria-hidden="true"
      >
        {m.icon}
      </span>
    );
  }
  if (mode === "word") {
    return (
      <span className={`inline-flex items-center gap-1.5 leading-none ${className}`}>
        <span className={`inline-flex items-center [&_svg]:w-3.5 [&_svg]:h-3.5 ${tintCls}`} aria-hidden="true">
          {m.icon}
        </span>
        {m.word}
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1 leading-none [&_svg]:w-3.5 [&_svg]:h-3.5 ${tintCls} ${className}`}
      title={title ?? m.word}
    >
      <span aria-hidden="true">{m.icon}</span>
      <span className="text-[10px] font-bold uppercase tracking-wider">{m.short}</span>
    </span>
  );
}
