"use client";

import { useEffect, useState } from "react";
import { useToast } from "@/ui/Toast";
import { confirmDialog } from "@/ui/confirm";
import {
  getWorkingCalendars,
  saveWorkingCalendars,
  resetWorkingCalendars,
  DEFAULT_REPLY_SLA_HOURS,
  type EntityCalendar,
  type DayOfWeek,
  type DayHours,
} from "@/data/working-calendars";
import { setUserOverride } from "@/data/users";
import { useAllActiveUsers } from "@/data/usersHooks";
import { COUNTRY_OPTIONS, type CountryCode } from "@/data/country-calendars";
import { TeammateLocalTime } from "@/ui/operations/TeammateLocalTime";
import { localTodayISO } from "@/lib/time";
import { setHolAbsUrl, refreshHolAbs, useHolAbsStatus } from "@/data/hol-abs";
import { getHolAbsFeedUrl, subscribeToHolAbsFeed } from "@/lib/supabase/holAbsRepo";

const DAYS: { key: DayOfWeek; label: string }[] = [
  { key: "mon", label: "Mon" }, { key: "tue", label: "Tue" }, { key: "wed", label: "Wed" }, { key: "thu", label: "Thu" }, { key: "fri", label: "Fri" }, { key: "sat", label: "Sat" }, { key: "sun", label: "Sun" },
];

export function WorkingCalendarsTab() {
  const toast = useToast();
  const teamUsers = useAllActiveUsers();
  const [cals, setCals] = useState<EntityCalendar[]>([]);
  const [activeEntity, setActiveEntity] = useState<"br" | "oj" | "gd">("br");

  /* Read on mount AND stay live (mirror PriceLadderTab) — a stale snapshot would
     clobber rows written by another tab/surface/the worker on the next edit. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onChange = () => setCals(getWorkingCalendars());
    onChange();
    window.addEventListener("br-working-calendars-changed", onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener("br-working-calendars-changed", onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);

  const holStatus = useHolAbsStatus();
  const [holDraft, setHolDraft] = useState("");
  const [holBusy, setHolBusy] = useState(false);
  /* Seed the field from the TEAM-GLOBAL stored link (the inbox's live sync
     isn't mounted on the Settings page, so read the shared row directly), and
     refresh once so the status line reflects the live feed here too. */
  useEffect(() => {
    let alive = true;
    const seed = () => {
      void getHolAbsFeedUrl().then((u) => { if (alive) setHolDraft(u); }).catch(() => {});
    };
    seed();
    void refreshHolAbs(teamUsers);
    /* Stay live: if another operator sets or clears the team link, reflect it
       here too (this page doesn't mount the inbox sync, so subscribe directly)
       — so nobody overwrites a link a teammate just set. */
    const unsub = subscribeToHolAbsFeed(() => { seed(); void refreshHolAbs(teamUsers); });
    return () => { alive = false; unsub(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const connectHolAbs = async () => {
    setHolBusy(true);
    try {
      await setHolAbsUrl(holDraft);
      await refreshHolAbs(teamUsers);
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Couldn't save the link.");
    } finally {
      setHolBusy(false);
    }
  };
  const disconnectHolAbs = async () => {
    setHolBusy(true);
    try {
      await setHolAbsUrl("");
      setHolDraft("");
      /* Reset the status to "off" right here — on the Settings page the inbox's
         live sync isn't mounted to do it, so without this the last connected
         line would linger after disconnecting. */
      await refreshHolAbs(teamUsers);
    } finally {
      setHolBusy(false);
    }
  };

  const cal = cals.find((c) => c.entity === activeEntity);

  const updateCal = (entity: "br" | "oj" | "gd", patch: Partial<EntityCalendar>) => {
    const next = cals.map((c) => (c.entity === entity ? { ...c, ...patch } : c));
    setCals(next);
    saveWorkingCalendars(next);
  };

  const updateHours = (day: DayOfWeek, hours: DayHours) => {
    if (!cal) return;
    updateCal(activeEntity, { hours: { ...cal.hours, [day]: hours } });
  };

  const addHoliday = () => {
    if (!cal) return;
    const today = localTodayISO();
    updateCal(activeEntity, { holidays: [...cal.holidays, { date: today, label: "New holiday" }] });
  };

  const removeHoliday = (idx: number) => {
    if (!cal) return;
    updateCal(activeEntity, { holidays: cal.holidays.filter((_, i) => i !== idx) });
  };

  const addVacation = () => {
    if (!cal) return;
    const today = localTodayISO();
    const [vy, vmo, vd] = today.split("-").map(Number);
    const inWeek = new Date(Date.UTC(vy, vmo - 1, vd + 7)).toISOString().slice(0, 10);
    updateCal(activeEntity, { vacations: [...cal.vacations, { start: today, end: inWeek, label: "New vacation" }] });
  };

  const removeVacation = (idx: number) => {
    if (!cal) return;
    updateCal(activeEntity, { vacations: cal.vacations.filter((_, i) => i !== idx) });
  };

  const handleReset = () => {
    confirmDialog({
      title: "Reset all calendars to defaults?",
      confirmLabel: "Reset",
      onConfirm: () => {
        resetWorkingCalendars();
        setCals(getWorkingCalendars());
        toast.show("Calendars reset", "info");
      },
    });
  };

  return (
    <div className="p-6">
      <div className="text-[16px] font-semibold text-gray-900">Working Calendars</div>
      <div className="text-[12px] text-gray-500 mt-1">
        Per-business working hours, holidays, vacations, and the reply target that drives the inbox
        overdue clock — plus each teammate's home country below. Alerts pause during closures.
      </div>

      {/* Live absence calendar (Hol-Abs) — the live layer over the overdue clock */}
      <div className="border border-gray-200 rounded p-4 mt-4">
        <div className="text-[13px] font-medium text-gray-800 mb-1">Live absence calendar (Hol-Abs)</div>
        <div className="text-[11px] text-gray-500 mb-3">
          Paste the shared &quot;Hol-Abs&quot; calendar&apos;s published iCloud link once — it&apos;s
          saved for the whole team, so every operator&apos;s inbox reads the same feed. SPRKS reads it
          live (every few minutes) and freezes a person&apos;s overdue clock while they&apos;re out —
          sick, day off, half day, leaving early. Title each event with the person (&quot;Jun —
          sick&quot;); anyone on the calendar who isn&apos;t on the team is ignored.
        </div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={holDraft}
            onChange={(e) => setHolDraft(e.target.value)}
            placeholder="webcal://p123-caldav.icloud.com/published/…"
            className="flex-1 px-2 py-1 text-[12px] border border-gray-300 rounded"
          />
          <button
            onClick={connectHolAbs}
            disabled={holBusy}
            className="px-2.5 py-1 text-[12px] rounded border border-gray-300 bg-gray-100 text-gray-800 hover:bg-gray-200 disabled:opacity-50"
          >
            {holBusy ? "Connecting…" : "Connect"}
          </button>
          {(holStatus.url || holDraft) && (
            <button
              onClick={disconnectHolAbs}
              disabled={holBusy}
              className="px-2.5 py-1 text-[12px] rounded border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-50"
            >
              Disconnect
            </button>
          )}
        </div>
        {holStatus.state === "ok" && (
          <div className="mt-2 text-[11px] text-emerald-600">
            Connected — {holStatus.eventCount} event{holStatus.eventCount === 1 ? "" : "s"},{" "}
            {holStatus.matchedOperators} teammate{holStatus.matchedOperators === 1 ? "" : "s"} matched.
          </div>
        )}
        {holStatus.state === "loading" && (
          <div className="mt-2 text-[11px] text-gray-500">Reading the calendar…</div>
        )}
        {holStatus.state === "error" && (
          <div className="mt-2 text-[11px] text-red-600">{holStatus.error}</div>
        )}
        {holStatus.state === "off" && (
          <div className="mt-2 text-[11px] text-gray-400">
            Not connected — the clock uses each person&apos;s country calendar only.
          </div>
        )}
      </div>

      <div className="flex items-center justify-between mt-4 mb-3">
        <div className="flex gap-1">
          {cals.map((c) => (
            <button
              key={c.entity}
              onClick={() => setActiveEntity(c.entity)}
              className={`px-2.5 py-1 text-[12px] rounded transition-colors ${activeEntity === c.entity ? "bg-gray-100 text-gray-900 font-medium" : "text-gray-500 hover:bg-gray-50"}`}
            >
              {c.label}
            </button>
          ))}
        </div>
        <button onClick={handleReset} className="px-2.5 py-1 text-[12px] border border-gray-300 rounded hover:bg-gray-50 text-gray-600">Reset</button>
      </div>

      {cal && (
        <div className="space-y-6">
          {/* Reply target — the inbox overdue SLA, in working hours */}
          <div className="border border-gray-200 rounded p-4">
            <div className="text-[13px] font-medium text-gray-800 mb-1">Reply target · {cal.label}</div>
            <div className="text-[11px] text-gray-500 mb-3">
              How much of the responsible person&apos;s working time may pass before a thread reads
              &quot;overdue&quot; (red) in the inbox. Counts only working hours — weekends, holidays and
              vacations are frozen. 8 ≈ one business day.
              <br />
              This governs the channels people wait on asynchronously — email, WhatsApp, calls.
              Live website chat is the exception and is not adjustable here: a visitor is on the page
              right now, so their thread turns overdue after 5 real minutes, evenings and weekends
              included.
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={80}
                value={cal.replySlaHours ?? DEFAULT_REPLY_SLA_HOURS}
                onChange={(e) =>
                  updateCal(activeEntity, {
                    replySlaHours: Math.max(1, Number(e.target.value) || DEFAULT_REPLY_SLA_HOURS),
                  })
                }
                className="w-20 px-2 py-1 text-[12px] border border-gray-300 rounded tabular-nums"
              />
              <span className="text-[12px] text-gray-600">working hours</span>
            </div>
          </div>
          {/* Working hours */}
          <div className="border border-gray-200 rounded p-4">
            <div className="text-[13px] font-medium text-gray-800 mb-3">Working hours · {cal.timezone}</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2">
              {DAYS.map((d) => {
                const h = cal.hours[d.key];
                return (
                  <div key={d.key} className={`border rounded p-2 ${h.open ? "border-emerald-200 bg-emerald-50/30" : "border-gray-200 bg-gray-50/50"}`}>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[11px] font-medium text-gray-700">{d.label}</span>
                      <input type="checkbox" checked={h.open} onChange={() => updateHours(d.key, { ...h, open: !h.open })} />
                    </div>
                    {h.open ? (
                      <div className="space-y-1">
                        <input type="time" value={h.from ?? "09:00"} onChange={(e) => updateHours(d.key, { ...h, from: e.target.value })} className="w-full px-1 py-0.5 text-[10px] border border-gray-300 rounded tabular-nums" />
                        <input type="time" value={h.to ?? "17:00"} onChange={(e) => updateHours(d.key, { ...h, to: e.target.value })} className="w-full px-1 py-0.5 text-[10px] border border-gray-300 rounded tabular-nums" />
                      </div>
                    ) : (
                      <div className="text-[10px] text-gray-400 italic h-[40px] flex items-center">Closed</div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Holidays */}
          <div className="border border-gray-200 rounded p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="text-[13px] font-medium text-gray-800">Holidays ({cal.holidays.length})</div>
              <button onClick={addHoliday} className="px-2 py-0.5 text-[11px] border border-gray-300 rounded hover:bg-gray-50">+ Add</button>
            </div>
            {cal.holidays.length === 0 ? (
              <div className="text-[12px] text-gray-400 italic">No holidays configured.</div>
            ) : (
              <div className="space-y-1">
                {cal.holidays.map((h, i) => (
                  <div key={i} className="flex items-center gap-2 py-1 border-b border-gray-100 last:border-0">
                    <input type="date" value={h.date} onChange={(e) => updateCal(activeEntity, { holidays: cal.holidays.map((x, j) => j === i ? { ...x, date: e.target.value } : x) })} className="px-1.5 py-0.5 text-[12px] border border-gray-300 rounded tabular-nums" />
                    <input type="text" value={h.label} onChange={(e) => updateCal(activeEntity, { holidays: cal.holidays.map((x, j) => j === i ? { ...x, label: e.target.value } : x) })} className="flex-1 px-1.5 py-0.5 text-[12px] border border-gray-300 rounded" />
                    <button onClick={() => removeHoliday(i)} className="px-1.5 py-0.5 text-[11px] border border-red-200 text-red-600 rounded hover:bg-red-50">×</button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Vacations */}
          <div className="border border-gray-200 rounded p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="text-[13px] font-medium text-gray-800">Vacation periods ({cal.vacations.length})</div>
              <button onClick={addVacation} className="px-2 py-0.5 text-[11px] border border-gray-300 rounded hover:bg-gray-50">+ Add</button>
            </div>
            {cal.vacations.length === 0 ? (
              <div className="text-[12px] text-gray-400 italic">No vacation periods configured.</div>
            ) : (
              <div className="space-y-1">
                {cal.vacations.map((v, i) => (
                  <div key={i} className="flex items-center gap-2 py-1 border-b border-gray-100 last:border-0">
                    <input type="date" value={v.start} onChange={(e) => updateCal(activeEntity, { vacations: cal.vacations.map((x, j) => j === i ? { ...x, start: e.target.value } : x) })} className="px-1.5 py-0.5 text-[12px] border border-gray-300 rounded tabular-nums" />
                    <span className="text-[10px] text-gray-400">→</span>
                    <input type="date" value={v.end} onChange={(e) => updateCal(activeEntity, { vacations: cal.vacations.map((x, j) => j === i ? { ...x, end: e.target.value } : x) })} className="px-1.5 py-0.5 text-[12px] border border-gray-300 rounded tabular-nums" />
                    <input type="text" value={v.label} onChange={(e) => updateCal(activeEntity, { vacations: cal.vacations.map((x, j) => j === i ? { ...x, label: e.target.value } : x) })} className="flex-1 px-1.5 py-0.5 text-[12px] border border-gray-300 rounded" />
                    <button onClick={() => removeVacation(i)} className="px-1.5 py-0.5 text-[11px] border border-red-200 text-red-600 rounded hover:bg-red-50">×</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Team — home countries: drives each person's inbox overdue clock */}
      <div className="border border-gray-200 rounded p-4 mt-6">
        <div className="text-[13px] font-medium text-gray-800 mb-1">Team — home countries</div>
        <div className="text-[11px] text-gray-500 mb-3">
          Each person&apos;s country sets the timezone, weekend and public holidays their inbox reply
          clock freezes on — so their threads never read &quot;overdue&quot; on their own days off.
        </div>
        <div className="space-y-1">
          {teamUsers.map((u) => (
            <div
              key={u.id}
              className="flex items-center gap-2 py-1 border-b border-gray-100 last:border-0"
            >
              <span className="flex-1 text-[12px] text-gray-700">{u.name}</span>
              <TeammateLocalTime
                homeCountry={u.homeCountry}
                className="text-[11px] text-gray-400 tabular-nums mr-1.5"
              />
              <select
                value={u.homeCountry ?? "BE"}
                onChange={(e) => setUserOverride(u.id, "homeCountry", e.target.value as CountryCode)}
                className="px-1.5 py-0.5 text-[12px] border border-gray-300 rounded text-gray-700"
              >
                {COUNTRY_OPTIONS.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
