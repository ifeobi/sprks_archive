"use client";

/* Activity — the admin-only system-wide activity page (Settings →
 * Activity, ?section=operations&tab=history). Re-conceived 2026-07-14 into ONE
 * engine behind THREE switchable lenses (Logbook · Ledger · Dossier) over the
 * durable audit spine (audit.record_history). The implementation lives in
 * ActivityPage; this module keeps the `HistoryPage` export the settings tab
 * wiring imports.
 *
 * The spine (schema/triggers/RLS/security model) is LOCKED and untouched — this
 * is the reading layer only. The per-record HistoryDrawer keeps its own shared
 * components (HistoryTimeline / useRecordHistory / humanize). */

export { ActivityPage as HistoryPage } from "./ActivityPage";
