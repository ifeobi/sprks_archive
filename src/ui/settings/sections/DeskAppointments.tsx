"use client";

import { Pill } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";
import { PhaseBBanner } from "./PhaseBBanner";

/* ─── Component ─── */

export function DeskAppointments() {
  const toast = useToast();

  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Meeting types, durations, reminder cadence, working hours, and calendar sync.
        Controls how appointments are scheduled, reminded, and rendered on the day view.
      </div>
      <PhaseBBanner reason="Every Configure / Add / Toggle / Edit button toasts only. Meeting-type catalogue and reminder cadences are read from a hardcoded list, not editable." />

      {/* ── Meeting types ── */}
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="flex items-center px-4 py-2 bg-gray-50 border-b border-gray-100 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
          <span className="flex-1">Meeting type</span>
          <span className="w-20 text-right">Default dur.</span>
          <span className="w-24 text-center">Channel</span>
          <span className="w-16 text-center">Status</span>
        </div>
        {([
          { name: "WhatsApp call", dur: "30 min", channel: "WhatsApp", tone: "green", active: true, desc: "Quick client calls \u2014 voice or video" },
          { name: "Video call", dur: "45 min", channel: "Zoom/Meet", tone: "blue", active: true, desc: "Screen-share capable \u2014 CAD reviews, atelier tours" },
          { name: "In person", dur: "60 min", channel: "—", tone: "gray", active: true, desc: "Office / showroom / client visit" },
          { name: "Walk-in (GD)", dur: "20 min", channel: "In-shop", tone: "orange", active: true, desc: "SampleRetailCo boutique walk-ins \u2014 Laurent logs" },
          { name: "Phone call", dur: "15 min", channel: "Phone", tone: "gray", active: false, desc: "Fallback for non-WhatsApp contacts" },
          { name: "WhatsApp video", dur: "30 min", channel: "WhatsApp", tone: "green", active: true, desc: "When screen-share needed but client prefers WA" },
        ] as const).map((m) => (
          <div key={m.name} className="group flex items-center px-4 py-2.5 border-b border-gray-50 hover:bg-gray-50/50">
            <div className="flex-1 min-w-0">
              <div className="text-[12px] font-medium text-gray-800">{m.name}</div>
              <div className="text-[10px] text-gray-400 mt-0.5 truncate">{m.desc}</div>
            </div>
            <div className="w-20 text-[11px] text-right text-gray-700 tabular-nums">{m.dur}</div>
            <div className="w-24 text-center">
              <Pill t={m.tone}>{m.channel}</Pill>
            </div>
            <div className="w-16 text-center">
              <span className={`inline-block w-2 h-2 rounded-full ${m.active ? "bg-emerald-400" : "bg-gray-300"}`} />
            </div>
            <span className="w-[60px] flex items-center justify-end shrink-0">
              <button
                onClick={() => toast.show(`Configure ${m.name}`)}
                className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
              >
                Edit
              </button>
            </span>
          </div>
        ))}
        <div className="px-4 py-2 bg-gray-50/30">
          <button
            onClick={() => toast.show("Add meeting type")}
            className="text-[11px] font-medium text-gray-600 hover:text-gray-900"
          >
            + Add meeting type
          </button>
        </div>
      </div>

      {/* ── Reminders ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Reminder cadence</div>
        <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-2.5">
          {([
            { label: "24h before", desc: "Email + WhatsApp reminder", active: true },
            { label: "1h before", desc: "WhatsApp only", active: true },
            { label: "15 min before", desc: "In-app desktop notification", active: true },
            { label: "On no-show (15 min after start)", desc: "Prompt to reschedule or mark no-show", active: false },
          ] as const).map((r) => (
            <div key={r.label} className="flex items-center gap-3 py-1">
              <span className={`w-2 h-2 rounded-full shrink-0 ${r.active ? "bg-emerald-400" : "bg-gray-300"}`} />
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-medium text-gray-800">{r.label}</div>
                <div className="text-[10px] text-gray-400">{r.desc}</div>
              </div>
              <button
                onClick={() => toast.show(`Toggle ${r.label}`)}
                className={`text-[10px] font-medium px-2 py-0.5 rounded border ${r.active ? "border-gray-200 text-gray-600 hover:bg-gray-50" : "border-gray-200 text-gray-400 hover:bg-gray-50"}`}
              >
                {r.active ? "On" : "Off"}
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* ── Working hours ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Working hours</div>
        <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-2">
          {([
            { ent: "BR", name: "SampleTradingCo · Antwerp", hours: "Mon–Fri 9:00 – 18:00 CET", tz: "Europe/Brussels" },
            { ent: "OJ", name: "SampleJewelryCo · Antwerp atelier", hours: "Mon–Fri 8:00 – 17:00 CET", tz: "Europe/Brussels" },
            { ent: "GD", name: "SampleRetailCo · Paris boutique", hours: "Tue–Sat 10:00 – 19:00 CET", tz: "Europe/Paris" },
          ] as const).map((w) => (
            <div key={w.ent} className="flex items-center gap-3 py-1">
              <span className="text-[9px] font-semibold text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded w-8 text-center shrink-0">{w.ent}</span>
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-medium text-gray-800 truncate">{w.name}</div>
                <div className="text-[10px] text-gray-400">{w.tz}</div>
              </div>
              <span className="text-[11px] tabular-nums text-gray-600">{w.hours}</span>
              <button
                onClick={() => toast.show(`Edit ${w.ent} hours`)}
                className="text-[10px] font-medium px-2 py-0.5 rounded border border-gray-200 text-gray-500 hover:bg-gray-50"
              >
                Edit
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* ── Scheduling policy ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Scheduling policy</div>
        <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
          {([
            { label: "Buffer between meetings", value: "10 min", desc: "Auto-blocked gap after each appointment" },
            { label: "Max concurrent meetings", value: "1 per person", desc: "Double-booking requires confirmation" },
            { label: "Min notice for new bookings", value: "2 hours", desc: "Protects against last-minute surprises" },
            { label: "Auto-decline outside hours", value: "On", desc: "Client-requested slots outside working hours get polite decline" },
          ] as const).map((p) => (
            <div key={p.label} className="flex items-center gap-3 py-0.5">
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-medium text-gray-800">{p.label}</div>
                <div className="text-[10px] text-gray-400">{p.desc}</div>
              </div>
              <span className="text-[11px] tabular-nums font-medium text-gray-700">{p.value}</span>
              <button
                onClick={() => toast.show(`Edit ${p.label}`)}
                className="text-[10px] font-medium px-2 py-0.5 rounded border border-gray-200 text-gray-500 hover:bg-gray-50"
              >
                Edit
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* ── Calendar sync ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Calendar sync</div>
        <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-2">
          {([
            { name: "Google Calendar", status: "Not connected", tone: "gray", desc: "Two-way sync with team Google workspaces" },
            { name: "Microsoft 365", status: "Not connected", tone: "gray", desc: "Exchange / Outlook calendars" },
            { name: "CalDAV (iCloud, Fastmail)", status: "Not connected", tone: "gray", desc: "Generic CalDAV endpoints" },
          ] as const).map((c) => (
            <div key={c.name} className="flex items-center gap-3 py-1.5">
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-medium text-gray-800">{c.name}</div>
                <div className="text-[10px] text-gray-400 truncate">{c.desc}</div>
              </div>
              <Pill t={c.tone}>{c.status}</Pill>
              <button
                onClick={() => toast.show(`Connect ${c.name}`)}
                className="text-[10px] font-medium px-2 py-0.5 rounded border border-gray-200 text-gray-500 hover:bg-gray-50"
              >
                Connect
              </button>
            </div>
          ))}
        </div>
        <div className="mt-2 text-[10px] text-gray-400">
          Phase B: OAuth flows + ICS pull. Today the day view renders from internal state only.
        </div>
      </div>
    </div>
  );
}
