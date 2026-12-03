"use client";

/* ═══ DeskVoice — Phone & Voice settings (Inbox screen) ═══════════════════════
   The home for the incoming-call channel. Shown in the Desk settings drawer
   under the "Phone & Voice" tab when the user is on the `inbox` screen — calls
   land in the Inbox as conversations, so this is where their setup + state live.

   Two jobs:
   1. HONEST go-live status — reads SPRKS's own data (voiceLineRepo) to say
      whether REAL calls are arriving, plus the two owner-only setup steps. No
      fake green: "live" means a real, non-simulated call was actually logged.
   2. Test-call control — fires a sample inbound call (ringing card → call log →
      AI voicemail summary → suggested inquiry). This replaces the old floating
      "Simulate call" launcher that used to sit over the sidebar avatar. The test
      ring is always tagged "Test" so it's never mistaken for real history.

   The real incoming-call card still rings at the app shell (CallerPop); only the
   test launcher moved here. */

import { useCallback, useEffect, useMemo, useState } from "react";

import { useIncomingCall } from "@/ui/chrome/IncomingCallProvider";
import { useDeskStore } from "@/ui/desk/DeskStore";
import { useContacts } from "@/lib/supabase/useContacts";
import { lineForExt, VOICE_LINES } from "@/data/phone-lines";
import { matchContactByPhone } from "@/logic/desk/phoneMatch";
import { channelMeta } from "@/ui/Icons";
import {
  fetchVoiceLineStatus,
  type VoiceLineStatus,
} from "@/lib/supabase/voiceLineRepo";
import { type User } from "@/data/users";
import { useAllActiveUsers } from "@/data/usersHooks";
import { useVoiceLineOwners, setLineOwner, eligibleLineOwners } from "@/data/voice-line-owners";
import { isOperatorAvailableNow } from "@/ui/chrome/callRouting";
import { entityColors, BRAND_COLORS } from "@/ui/tokens";
import { useToast } from "@/ui/Toast";
import { useSoftphoneOptional } from "@/ui/chrome/softphone/SoftphoneProvider";
import {
  fetchSoftphoneConfig,
  saveSoftphoneConfig,
  type PublicSoftphoneConfig,
} from "@/lib/softphone/operatorSip";
import { setupRequiredMessage } from "@/lib/softphone/mintToken";
import { useMyWorkingHours } from "@/logic/calls/useMyWorkingHours";
import type { WorkingHours, WorkingHoursSlot } from "@/data/users";
import { PhoneCostsCard } from "@/ui/settings/sections/PhoneCostsCard";
import {
  isCallRingMuted,
  setCallRingMuted,
  subscribeCallRingMute,
} from "@/logic/calls/callRingAlerts";
import {
  isLivechatPingMuted,
  setLivechatPingMuted,
  subscribeLivechatMute,
} from "@/logic/desk/livechatAlerts";
import {
  DEFAULT_QUIET_HOURS,
  readQuietHours,
  setQuietHours as saveQuietHours,
  subscribeQuietHours,
  type QuietHoursPref,
} from "@/logic/alerts/quietHours";

/* eslint-disable @typescript-eslint/no-explicit-any */

/* Representative voicemail used by the test launcher to exercise the AI-summary
   render. Clearly a sample — the logged call carries the "Test" chip. */
const SAMPLE_VOICEMAIL = {
  summary:
    "Caller asked whether the 3,02ct round D VS1 they were quoted last week is still available, and whether the price can move. Wants a callback today.",
  keyPoints: [
    "Re: 3,02ct round D VS1 quote",
    "Asking if still available",
    "Wants a price review",
    "Callback requested today",
  ],
  transcript:
    "Hi, this is Rajesh from Shah Diamonds. I'm calling about the three-oh-two carat round we discussed last week — just checking if it's still available and whether there's any movement on the price. Please call me back today if you can. Thanks.",
};

/* Lines to rotate the known-caller scenarios across (so the entity changes
   between test rings). Falls back to SampleJewelryCo. */
const DEMO_LINES = ["7200", "7202", "1153"];

function relTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const secs = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (secs < 60) return "just now";
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function DeskVoice({ onClose }: { onClose?: () => void }) {
  const { ring } = useIncomingCall();
  const store = useDeskStore();
  const { contacts } = useContacts();

  /* ── Honest line status ── */
  const [status, setStatus] = useState<VoiceLineStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    const s = await fetchVoiceLineStatus();
    setStatus(s);
    setLoadingStatus(false);
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  /* ── Test-call scenarios (ported from the old floating launcher) ── */
  const withPhone = useMemo(
    () =>
      (contacts ?? [])
        .filter(
          (c: any) =>
            typeof c?.phone === "string" || typeof c?.whatsapp === "string",
        )
        .slice(0, 3),
    [contacts],
  );

  const fire = useCallback(
    (fromNumber: string, ext: string) => {
      ring({ fromNumber, ext, simulated: true });
      onClose?.();
    },
    [ring, onClose],
  );

  const fireVoicemail = useCallback(() => {
    const target = withPhone[0] as any;
    const fromNumber = (target?.phone ?? target?.whatsapp ?? "+32 491 00 11 22") as string;
    const contact = target ? matchContactByPhone(fromNumber, contacts as any[]).contact : null;
    const callId = `CALL-VM-${Date.now().toString(36).toUpperCase()}`;
    onClose?.();
    /* Fire the call; its store dispatch is synchronous but the ref the enrich
       steps read syncs a render later — so POLL until attachCallSummary finds
       the logged call (returns true), THEN post the summary + the suggestion.
       For real calls the worker enriches minutes later, so there's no race. */
    void store.logInboundCall({
      callId,
      fromNumber,
      ext: "7200",
      status: "voicemail",
      contact,
      simulated: true,
    });
    let tries = 0;
    const enrich = () => {
      const attached = store.attachCallSummary(callId, SAMPLE_VOICEMAIL);
      if (attached) {
        store.suggestInquiryFromCall(callId, {
          title: "3,02ct round D VS1 — price review",
          dealType: "diamond",
          summary:
            "Caller is following up on a quoted stone and wants a price review — looks like a live inquiry.",
          valueHint: "≈ €95,000 stone",
        });
      } else if (tries++ < 30) {
        setTimeout(enrich, 120);
      }
    };
    setTimeout(enrich, 120);
  }, [withPhone, contacts, store, onClose]);

  return (
    <div className="space-y-5">
      <div className="text-[11px] text-gray-500 leading-relaxed">
        Incoming calls ring here and land in the Inbox as conversations —
        matched to the caller, the brand line they dialled, and their open
        inquiries. SPRKS suggests an inquiry from the call; you confirm.
      </div>

      {/* ── Live status ── */}
      <LineStatusCard
        status={status}
        loading={loadingStatus}
        onRefresh={() => void loadStatus()}
      />

      {/* ── Go-live checklist (owner steps) ── */}
      <GoLiveChecklist live={status?.live ?? false} />

      {/* ── Where each call rule is set (SPRKS vs the phone system) ── */}
      <CallRulesGuide />

      {/* ── Who answers each line (per-user live-call routing) ── */}
      <LineOwnersCard />

      {/* ── Working hours — when this operator is available for calls ── */}
      <WorkingHoursEditor />

      {/* ── Ring & alerts — this browser's sounds, and when they stay quiet ── */}
      <RingAndAlertsCard />

      {/* ── Your softphone (answer in the browser — Phase B) ── */}
      <YourSoftphoneCard />

      {/* ── Outbound calling (call back from SPRKS — Lane B) ── */}
      <OutboundCallingCard />

      {/* ── What the phones cost + the DIDWW auto top-up switch ── */}
      <PhoneCostsCard />

      {/* ── Test a call ── */}
      <section className="space-y-2">
        <div className="text-[12px] font-semibold text-gray-800">Test the call flow</div>
        <div className="text-[11px] text-gray-500 leading-relaxed">
          Fire a sample inbound call to see the full flow end-to-end. Every test
          ring is tagged <span className="font-medium text-gray-600">Test</span>{" "}
          in the call log — it never counts as a real call.
        </div>

        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          {withPhone.map((c: any, i: number) => {
            const ext = DEMO_LINES[i % DEMO_LINES.length];
            const line = lineForExt(ext);
            const number = (c.phone ?? c.whatsapp) as string;
            return (
              <TestRow
                key={c.uuid ?? c.id ?? i}
                title={c.name ?? "Contact"}
                hint={line?.label ?? "SampleJewelryCo"}
                onClick={() => fire(number, ext)}
              />
            );
          })}
          <TestRow
            title="Unknown number"
            hint="SampleTradingCo"
            onClick={() => fire("+32 491 00 11 22", "1153")}
          />
          <TestRow
            title="Leave a voicemail"
            hint="+ AI summary"
            onClick={fireVoicemail}
            last
          />
          {withPhone.length === 0 && (
            <div className="px-3 py-2.5 text-[10.5px] text-gray-400 leading-snug border-t border-gray-100">
              No contacts with a saved number yet — the unknown-caller and
              voicemail tests still work.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

/* ─── Who answers each line — per-user live-call routing ─── */
function LineOwnersCard() {
  const { owners, loadError } = useVoiceLineOwners();
  const users = useAllActiveUsers();
  const toast = useToast();
  const [savingExt, setSavingExt] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  /* Refresh the "available now" hint each minute so it never reads stale. */
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const userById = useMemo(() => {
    const m = new Map<string, User>();
    for (const u of users) m.set(u.id, u);
    return m;
  }, [users]);

  const save = useCallback(
    async (ext: string, ownerUserId: string, alwaysRing: boolean) => {
      setSavingExt(ext);
      const res = await setLineOwner(ext, ownerUserId, alwaysRing);
      setSavingExt(null);
      if (!res.ok) {
        const denied = res.error?.includes("row-level") || res.error?.includes("policy");
        toast.show(
          denied
            ? "Only the owner account can change line responsibility."
            : `Couldn't save — ${res.error ?? "try again"}.`,
          "error",
        );
      }
    },
    [toast],
  );

  return (
    <section className="space-y-2">
      <div className="text-[12px] font-semibold text-gray-800">Who answers each line</div>
      <div className="text-[11px] text-gray-500 leading-relaxed">
        Pick the person responsible for each brand line. A live call rings their
        screen when they&rsquo;re within their working hours; if they&rsquo;re off,
        it rings the rest of that brand&rsquo;s team instead. A line left{" "}
        <span className="text-gray-600">unassigned</span> rings everyone on that
        brand who can take client calls, at any hour — so a call is never missed
        while nobody owns the line.
      </div>

      {loadError && (
        <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 leading-relaxed">
          Couldn&rsquo;t load line ownership just now — what you see may not reflect
          the saved settings. Reopen this panel to retry before changing anything.
        </div>
      )}

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        {VOICE_LINES.map((line, i) => {
          const o = owners[line.ext];
          /* No saved row = UNASSIGNED. Not "Ben by default": the live-call
             router treats an unassigned line as ringing everyone eligible at any
             hour, so pre-selecting a name here would show a configuration that
             does not exist and contradict what actually happens on a call. */
          const assigned = Boolean(o?.ownerUserId);
          const ownerUser = assigned ? userById.get(o.ownerUserId) : undefined;
          // Only active operators cleared for phone duty and scoped to the line's
          // entity can own it. eligibleLineOwners applies the same rule the
          // live-call router validates the owner with, so this list can never
          // offer someone the router would then ignore.
          const eligible = eligibleLineOwners(users, line.entity);
          const accent = entityColors[line.entity];
          const brandColor = line.brand ? BRAND_COLORS[line.brand] : accent;
          const alwaysRing = o?.alwaysRing ?? false;
          const available = ownerUser ? isOperatorAvailableNow(ownerUser, nowMs) : false;
          return (
            <div
              key={line.ext}
              className={`px-3 py-2.5 flex items-center gap-2 ${
                i < VOICE_LINES.length - 1 ? "border-b border-gray-100" : ""
              }`}
            >
              <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: brandColor }} />
              <div className="min-w-0 flex-1">
                <div className="text-[12px] text-gray-800 truncate">
                  {line.label}
                  {!line.built && (
                    <span className="ml-1 text-[10px] text-amber-600">· not built yet</span>
                  )}
                </div>
                <div className="text-[10px] text-gray-400 tabular-nums">{line.display}</div>
              </div>

              <select
                value={assigned ? o.ownerUserId : ""}
                disabled={savingExt === line.ext}
                onChange={(e) => e.target.value && save(line.ext, e.target.value, alwaysRing)}
                className="text-[11px] border border-gray-200 rounded px-1.5 py-1 bg-white text-gray-700 max-w-[120px] disabled:opacity-50"
                aria-label={`Responsible operator for ${line.label}`}
              >
                {!assigned && <option value="">Unassigned</option>}
                {eligible.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>

              {/* "Any time" only means something once a line HAS an owner —
                  an unassigned line already rings everyone at every hour. */}
              <label
                className={`flex items-center gap-1 text-[10px] shrink-0 select-none ${
                  assigned ? "text-gray-500 cursor-pointer" : "text-gray-300"
                }`}
                title={
                  assigned
                    ? "Ring this owner even outside their working hours"
                    : "Pick someone first — an unassigned line already rings any time"
                }
              >
                <input
                  type="checkbox"
                  checked={alwaysRing}
                  disabled={savingExt === line.ext || !assigned}
                  onChange={(e) => assigned && save(line.ext, o.ownerUserId, e.target.checked)}
                  className="accent-gray-700"
                />
                any time
              </label>

              <span
                className="text-[9px] shrink-0 w-[76px] text-right"
                style={{
                  color: !assigned ? "#d97706" : alwaysRing || available ? "#10b981" : "#9ca3af",
                }}
                title={
                  !assigned
                    ? "Nobody is responsible for this line yet — a call on it rings every operator of this brand who can take client calls, at any hour"
                    : alwaysRing
                      ? "Rings any time"
                      : available
                        ? "Within working hours now"
                        : "Outside working hours — falls back to the team"
                }
              >
                {!assigned
                  ? "rings everyone"
                  : alwaysRing
                    ? "any time"
                    : available
                      ? "available"
                      : "after hours"}
              </span>
            </div>
          );
        })}
      </div>

      <div className="text-[10px] text-gray-400 leading-relaxed">
        This sets whose <span className="text-gray-500">screen</span> the call pops on. The card is a
        best-effort live alert — a call always lands in the Inbox even if the pop is missed. Which
        physical phone rings is configured in your phone system.
      </div>
    </section>
  );
}

/* ─── Working hours — when this operator is available for calls ─── */

type DayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
const DAYS: { key: DayKey; label: string }[] = [
  { key: "mon", label: "Mon" },
  { key: "tue", label: "Tue" },
  { key: "wed", label: "Wed" },
  { key: "thu", label: "Thu" },
  { key: "fri", label: "Fri" },
  { key: "sat", label: "Sat" },
  { key: "sun", label: "Sun" },
];

function WorkingHoursEditor() {
  const { hours, dirty, loading, setHours, save } = useMyWorkingHours();
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  const setDay = useCallback(
    (day: DayKey, slot: WorkingHoursSlot | null) => {
      setHours({ ...(hours as WorkingHours), [day]: slot });
    },
    [hours, setHours],
  );

  const handleSave = useCallback(async () => {
    setSaving(true);
    const res = await save();
    setSaving(false);
    if (res.ok) toast.show("Working hours saved", "success");
    else toast.show(`Couldn't save — ${res.error ?? "try again"}`, "error");
  }, [save, toast]);

  // An active day whose end isn't after its start is a broken schedule — it would
  // make the operator silently unavailable all that day — so block the save on it.
  const invalidDay = (slot: WorkingHoursSlot | null): boolean =>
    slot !== null && slot.start >= slot.end;
  const hasInvalid = DAYS.some(({ key }) =>
    invalidDay((hours as WorkingHours)[key] as WorkingHoursSlot | null),
  );

  return (
    <section className="space-y-2">
      <div className="text-[12px] font-semibold text-gray-800">Your working hours</div>
      <div className="text-[11px] text-gray-500 leading-relaxed">
        When you&rsquo;re available to answer calls on your assigned lines. Outside
        these times, calls fall back to an available teammate — nobody misses a
        customer because you&rsquo;re off.
      </div>

      {loading ? (
        <div className="text-[11px] text-gray-400 px-1">Loading…</div>
      ) : (
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          {DAYS.map(({ key, label }, i) => {
            const slot = (hours as WorkingHours)[key] as WorkingHoursSlot | null;
            const isOpen = slot !== null;
            return (
              <div
                key={key}
                className={`px-3 py-2 flex items-center gap-2.5 ${
                  i < DAYS.length - 1 ? "border-b border-gray-100" : ""
                }`}
              >
                <span className="w-7 text-[11px] text-gray-700 font-medium shrink-0">
                  {label}
                </span>
                <input
                  type="checkbox"
                  checked={isOpen}
                  onChange={(e) =>
                    setDay(key, e.target.checked ? { start: "09:00", end: "18:00" } : null)
                  }
                  className="accent-gray-700 shrink-0"
                />
                {isOpen ? (
                  <>
                    <input
                      type="time"
                      value={slot.start}
                      onChange={(e) => setDay(key, { ...slot, start: e.target.value })}
                      className={`text-[11px] border rounded px-1.5 py-1 bg-white text-gray-700 w-[76px] tabular-nums ${
                        invalidDay(slot) ? "border-red-400" : "border-gray-200"
                      }`}
                    />
                    <span className="text-[10px] text-gray-400 select-none">–</span>
                    <input
                      type="time"
                      value={slot.end}
                      onChange={(e) => setDay(key, { ...slot, end: e.target.value })}
                      className={`text-[11px] border rounded px-1.5 py-1 bg-white text-gray-700 w-[76px] tabular-nums ${
                        invalidDay(slot) ? "border-red-400" : "border-gray-200"
                      }`}
                    />
                    {invalidDay(slot) && (
                      <span className="text-[10px] text-red-500">
                        End must be after start
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-[10.5px] text-gray-400 italic">Day off</span>
                )}
              </div>
            );
          })}
          <div className="px-3 py-2 border-t border-gray-100 flex items-center justify-between">
            <span className="text-[10px] text-gray-400 tabular-nums">
              {(hours as WorkingHours).timezone}
            </span>
            <button
              onClick={handleSave}
              disabled={saving || !dirty || hasInvalid}
              className="text-[11px] px-3 py-1 rounded-md bg-gray-900 text-white font-medium hover:bg-gray-800 transition-colors disabled:opacity-40"
            >
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      )}

      <div className="text-[10px] text-gray-400 leading-relaxed">
        Timezone is set from your account. To change it, update your home city in
        Account → Personal preferences.
      </div>
    </section>
  );
}

/* ─── Ring & alerts — the sounds this browser makes, and when it stays quiet ───
   Three controls, all live the instant they are touched: no Save button, because
   each one is a single stored preference the alert reads at the moment it fires.
   The preferences already existed and were already honoured (callRingAlerts /
   livechatAlerts have read them since they were written) — what was missing was
   any way for an operator to see or change them.

   SOUND ONLY, and the copy says so. Quiet hours never hide a call: the card
   still pops, the tab title still badges, the live band still shows, the OS
   notification still posts. Anything else would be a silent drop with a
   friendly label on it. */
function RingAndAlertsCard() {
  /* Persisted-store values drift between the server render and the client mount,
     so everything derived from them waits for `mounted` (house hydration rule). */
  const [mounted, setMounted] = useState(false);
  const [ringOn, setRingOn] = useState(true);
  const [chimeOn, setChimeOn] = useState(true);
  const [quiet, setQuiet] = useState<QuietHoursPref>(DEFAULT_QUIET_HOURS);

  useEffect(() => {
    const sync = () => {
      setRingOn(!isCallRingMuted());
      setChimeOn(!isLivechatPingMuted());
      setQuiet(readQuietHours());
    };
    sync();
    setMounted(true);
    /* Cross-tab too: muting the ring in one window should show as muted here. */
    const offRing = subscribeCallRingMute(sync);
    const offChime = subscribeLivechatMute(sync);
    const offQuiet = subscribeQuietHours(sync);
    return () => {
      offRing();
      offChime();
      offQuiet();
    };
  }, []);

  const applyQuiet = useCallback((next: QuietHoursPref) => {
    setQuiet(next);
    saveQuietHours(next);
  }, []);

  /* An empty window (start === end) is read as "never quiet" rather than "always
     quiet" — say so, instead of leaving the operator to discover it at 3am. */
  const emptyWindow = quiet.enabled && quiet.start === quiet.end;

  return (
    <section className="space-y-2">
      <div className="text-[12px] font-semibold text-gray-800">Ring &amp; alerts</div>
      <div className="text-[11px] text-gray-500 leading-relaxed">
        What this browser is allowed to make a noise about. Settings are per
        browser, not per account — silence this laptop without silencing your
        phone.
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="px-3 py-2.5 flex items-center gap-2.5 border-b border-gray-100">
          <input
            id="alert-ring-sound"
            type="checkbox"
            checked={mounted ? ringOn : true}
            onChange={(e) => {
              setRingOn(e.target.checked);
              setCallRingMuted(!e.target.checked);
            }}
            className="accent-gray-700 shrink-0"
          />
          <label htmlFor="alert-ring-sound" className="min-w-0 flex-1 cursor-pointer">
            <div className="text-[12px] text-gray-800">Incoming-call ring sound</div>
            <div className="text-[10.5px] text-gray-400 leading-snug">
              The repeating tone while a call is ringing. One tab of this browser
              plays it — the card and the tab title show on all of them either way.
            </div>
          </label>
        </div>

        <div className="px-3 py-2.5 flex items-center gap-2.5 border-b border-gray-100">
          <input
            id="alert-chat-chime"
            type="checkbox"
            checked={mounted ? chimeOn : true}
            onChange={(e) => {
              setChimeOn(e.target.checked);
              setLivechatPingMuted(!e.target.checked);
            }}
            className="accent-gray-700 shrink-0"
          />
          <label htmlFor="alert-chat-chime" className="min-w-0 flex-1 cursor-pointer">
            <div className="text-[12px] text-gray-800">Website-chat chime</div>
            <div className="text-[10.5px] text-gray-400 leading-snug">
              The single soft ding when a website visitor writes in, and the one
              reminder if nobody has picked the chat up after a minute.
            </div>
          </label>
        </div>

        <div className="px-3 py-2.5">
          <div className="flex items-center gap-2.5">
            <input
              id="alert-quiet-hours"
              type="checkbox"
              checked={mounted ? quiet.enabled : false}
              onChange={(e) => applyQuiet({ ...quiet, enabled: e.target.checked })}
              className="accent-gray-700 shrink-0"
            />
            <label htmlFor="alert-quiet-hours" className="text-[12px] text-gray-800 cursor-pointer">
              Quiet hours
            </label>
            {mounted && quiet.enabled && (
              <>
                <span className="flex-1" />
                <input
                  type="time"
                  value={quiet.start}
                  onChange={(e) => applyQuiet({ ...quiet, start: e.target.value })}
                  aria-label="Quiet hours start"
                  className={`text-[11px] border rounded px-1.5 py-1 bg-white text-gray-700 w-[76px] tabular-nums ${
                    emptyWindow ? "border-amber-400" : "border-gray-200"
                  }`}
                />
                <span className="text-[10px] text-gray-400 select-none">–</span>
                <input
                  type="time"
                  value={quiet.end}
                  onChange={(e) => applyQuiet({ ...quiet, end: e.target.value })}
                  aria-label="Quiet hours end"
                  className={`text-[11px] border rounded px-1.5 py-1 bg-white text-gray-700 w-[76px] tabular-nums ${
                    emptyWindow ? "border-amber-400" : "border-gray-200"
                  }`}
                />
              </>
            )}
          </div>
          <div className="text-[10.5px] text-gray-400 leading-snug mt-1">
            Silences sounds only — the live band always shows.
          </div>
          {mounted && emptyWindow && (
            <div className="text-[10px] text-amber-600 leading-snug mt-1">
              Start and end are the same, so nothing is silenced. Set an end time
              after the start (a window that crosses midnight, like 22:00–07:00,
              works).
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/* ─── Your softphone — answer calls in the browser (Phase B) ─── */
function YourSoftphoneCard() {
  const softphone = useSoftphoneOptional();
  const toast = useToast();

  const [config, setConfig] = useState<PublicSoftphoneConfig | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [micState, setMicState] = useState<"idle" | "testing" | "ok" | "denied">("idle");

  // Editable fields (seeded from the loaded config).
  const [username, setUsername] = useState("");
  const [domain, setDomain] = useState("sip.phone.systems");
  const [wssUrl, setWssUrl] = useState("wss://sip.phone.systems");
  const [password, setPassword] = useState("");
  const [enabled, setEnabled] = useState(false);

  const applyConfig = useCallback((c: PublicSoftphoneConfig) => {
    setConfig(c);
    setUsername(c.sipUsername);
    setDomain(c.sipDomain || "sip.phone.systems");
    setWssUrl(c.wssUrl || "wss://sip.phone.systems");
    setEnabled(c.enabled);
    setPassword(""); // never prefill the secret
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const res = await fetchSoftphoneConfig();
      if (!alive) return;
      if (res.ok) {
        setLoadError(false);
        applyConfig(res.config);
      } else {
        // 401 (no session) just means "not signed in here" — not an error to alarm about.
        setLoadError(res.status !== 401);
      }
    })();
    return () => {
      alive = false;
    };
  }, [applyConfig]);

  const save = useCallback(async () => {
    setSaving(true);
    const res = await saveSoftphoneConfig({
      sipUsername: username.trim(),
      sipDomain: domain.trim(),
      wssUrl: wssUrl.trim(),
      enabled,
      ...(password ? { password } : {}),
    });
    setSaving(false);
    if (res.ok) {
      applyConfig(res.config);
      toast.show("Softphone settings saved", "success");
      // Reflect the change in the LIVE registration without a reload — but only
      // touch the registration if there's a real change to apply, so a save while
      // the softphone is idle doesn't churn the status dot off→on for nothing.
      if (softphone) {
        /* Always drop any existing registration/client FIRST — including a stale
           one left in the "failed" state after a transport drop (the client is
           kept there for auto-reconnect). goOnline() early-returns if a client is
           still present, so without an unconditional goOffline a creds change made
           during that window would silently never apply. goOffline is a safe no-op
           when nothing is live, so an idle save doesn't churn the status dot. */
        await softphone.goOffline();
        if (res.config.enabled) void softphone.goOnline(); // re-register with the new creds
      }
    } else {
      toast.show(`Couldn't save — ${res.error}`, "error");
    }
  }, [username, domain, wssUrl, enabled, password, applyConfig, toast, softphone]);

  const testMic = useCallback(async () => {
    setMicState("testing");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      setMicState("ok");
    } catch {
      setMicState("denied");
    }
  }, []);

  // Live registration status from the provider (honest about why it can't go online).
  const reg = softphone?.state.registration ?? "idle";
  const statusLabel =
    reg === "registered"
      ? "Online — you can answer calls here"
      : reg === "registering"
        ? "Connecting…"
        : reg === "setup_required"
          ? "Waiting on phone-system setup"
          : reg === "failed"
            ? "Couldn't connect"
            : enabled
              ? "Starting…"
              : "Off";
  const statusColor =
    reg === "registered" ? "#10b981" : reg === "failed" ? "#ef4444" : reg === "registering" ? "#f59e0b" : "#9ca3af";
  const setupDetail =
    reg === "setup_required" && softphone?.setupReason ? setupRequiredMessage(softphone.setupReason) : null;

  const dirty =
    !!config &&
    (username.trim() !== config.sipUsername ||
      domain.trim() !== (config.sipDomain || "sip.phone.systems") ||
      wssUrl.trim() !== (config.wssUrl || "wss://sip.phone.systems") ||
      enabled !== config.enabled ||
      password.length > 0);

  const inputCls =
    "text-[11px] border border-gray-200 rounded px-2 py-1 bg-white text-gray-700 w-full disabled:opacity-50";

  return (
    <section className="space-y-2">
      <div className="text-[12px] font-semibold text-gray-800">Your softphone</div>
      <div className="text-[11px] text-gray-500 leading-relaxed">
        Answer calls to your lines right here in the browser. Set up your SIP extension below;
        once your phone-system admin enables it, the ring card lets you{" "}
        <span className="font-medium text-gray-600">pick up here</span> instead of on your phone.
      </div>

      {/* Live status */}
      <div className="flex items-center gap-2 text-[11px]">
        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: statusColor }} />
        <span className="text-gray-700">{statusLabel}</span>
      </div>
      {setupDetail && (
        <div className="text-[10.5px] text-gray-500 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 leading-relaxed">
          {setupDetail}
        </div>
      )}

      {loadError && (
        <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 leading-relaxed">
          Couldn&rsquo;t load your softphone settings just now. Reopen this panel to retry before
          changing anything.
        </div>
      )}

      {/* Config form */}
      <div className="bg-white border border-gray-200 rounded-lg p-3 space-y-2.5">
        <label className="block">
          <span className="text-[10.5px] text-gray-500">Extension (SIP username)</span>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            disabled={saving}
            placeholder="e.g. 7200"
            className={inputCls}
            autoComplete="off"
          />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="text-[10.5px] text-gray-500">Domain</span>
            <input
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              disabled={saving}
              className={inputCls}
              autoComplete="off"
            />
          </label>
          <label className="block">
            <span className="text-[10.5px] text-gray-500">WSS URL</span>
            <input
              value={wssUrl}
              onChange={(e) => setWssUrl(e.target.value)}
              disabled={saving}
              className={inputCls}
              autoComplete="off"
            />
          </label>
        </div>
        <label className="block">
          <span className="text-[10.5px] text-gray-500">
            SIP password{" "}
            {config?.hasSecret && <span className="text-emerald-600">· saved (leave blank to keep)</span>}
          </span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={saving}
            placeholder={config?.hasSecret ? "••••••••" : "SIP password"}
            className={inputCls}
            autoComplete="new-password"
          />
        </label>

        <div className="flex items-center justify-between pt-0.5">
          <label className="flex items-center gap-1.5 text-[11px] text-gray-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={enabled}
              disabled={saving}
              onChange={(e) => setEnabled(e.target.checked)}
              className="accent-gray-700"
            />
            Use my softphone
          </label>
          <div className="flex items-center gap-2">
            <button
              onClick={testMic}
              disabled={micState === "testing"}
              className="text-[10.5px] px-2 py-1 rounded border border-gray-200 hover:bg-gray-50 text-gray-500 transition-colors disabled:opacity-50"
            >
              {micState === "testing"
                ? "Testing…"
                : micState === "ok"
                  ? "Mic ✓"
                  : micState === "denied"
                    ? "Mic blocked"
                    : "Test mic"}
            </button>
            <button
              onClick={save}
              disabled={saving || !dirty}
              className="text-[11px] px-3 py-1 rounded-md bg-gray-900 text-white font-medium hover:bg-gray-800 transition-colors disabled:opacity-40"
            >
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
        {micState === "denied" && (
          <div className="text-[10px] text-amber-600 leading-snug">
            Microphone access is blocked — allow it in your browser to answer calls here.
          </div>
        )}
      </div>

      <div className="text-[10px] text-gray-400 leading-relaxed">
        Answering in the browser needs your extension created in the phone system by your admin.
        Until then your calls ring your phone and log to the Inbox as usual — nothing is lost.
      </div>
    </section>
  );
}

/* ─── Outbound calling — call back from SPRKS (Lane B) ───
   HONEST, display-only: it reads the softphone's own registration + the
   server-computed outbound eligibility (no fake probe), and lists the three
   go-live steps in plain English. No toggles here — outbound is blessed
   out-of-band (service-role) at go-live; the operator can't switch it on. */
function OutboundCallingCard() {
  const softphone = useSoftphoneOptional();
  const reg = softphone?.state.registration ?? "idle";
  const registered = reg === "registered";
  const outboundOk = softphone?.outboundEligibility.outboundOk ?? false;
  const configured = softphone?.outboundEligibility.configured ?? false;

  const rows: { label: string; ok: boolean | null; detail: string }[] = [
    {
      label: "Your extension is set up",
      ok: configured,
      detail: configured ? "SIP extension saved above." : "Add your SIP extension in Your softphone above.",
    },
    {
      label: "Your softphone is online",
      ok: registered,
      detail: registered ? "Registered — ready to place calls." : "Bring your softphone online above.",
    },
    {
      label: "Outbound enabled on this account",
      ok: outboundOk,
      detail: outboundOk
        ? "This extension is cleared to place calls."
        : "Not enabled yet — the go-live steps below turn it on.",
    },
    {
      // We can't probe the provider's trunk, so this is a static honest note,
      // never a fake green — the operator confirms it in the DIDWW portal.
      label: "Provider outbound service (Voice OUT)",
      ok: null,
      detail: "Activated in your DIDWW portal (SPRKS can't read this — confirm it there).",
    },
  ];

  // `verifiable` = SPRKS can actually confirm this step from its own data (the
  // blessing/rotation lives in our DB). The two provider steps are configured
  // outside SPRKS, so they render as neutral/open with an honest "can't check
  // this" note — never an auto-green we can't back up (finding 11).
  const steps = [
    {
      title: "Activate Voice OUT at DIDWW",
      detail:
        "In DIDWW, enable outbound (Voice OUT) for your account, set the destination whitelist + a prepaid spend cap, and top up the balance.",
      verifiable: false,
    },
    {
      title: "Enable outbound + caller ID in phone.systems",
      detail:
        "In phone.systems, allow outbound calling on the extension and set its outgoing caller ID to the brand line the call-backs should show.",
      verifiable: false,
    },
    {
      title: "Bless + rotate the credential",
      detail:
        "Rotate the extension's SIP password and mark it outbound-blessed (done once, securely, by the SPRKS owner). Any later Settings save clears this — re-bless if you change the password.",
      verifiable: true,
    },
  ];

  return (
    <section className="space-y-2">
      <div className="text-[12px] font-semibold text-gray-800">Calling back from SPRKS</div>
      <div className="text-[11px] text-gray-500 leading-relaxed">
        Once outbound is on, a <span className="font-medium text-gray-600">Call back</span> button
        appears on voice threads and missed-call cards — it dials the caller from the brand line their
        call came in on, and logs the call to the same thread.
      </div>

      {/* Honest status rows */}
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        {rows.map((r, i) => (
          <div
            key={r.label}
            className={`flex items-start gap-2.5 px-3 py-2.5 ${
              i < rows.length - 1 ? "border-b border-gray-100" : ""
            }`}
          >
            <span
              className="mt-0.5 w-2 h-2 rounded-full shrink-0"
              style={{ background: r.ok === true ? "#10b981" : r.ok === false ? "#9ca3af" : "#f59e0b" }}
            />
            <div className="min-w-0">
              <div className="text-[11.5px] text-gray-800">
                {r.label}
                <span className="ml-1.5 text-[10px] text-gray-400">
                  {r.ok === true ? "· yes" : r.ok === false ? "· not yet" : "· at your provider"}
                </span>
              </div>
              <div className="text-[10.5px] text-gray-500 mt-0.5 leading-relaxed">{r.detail}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Go-live checklist — plain-English steps, no fake toggles */}
      <div className="text-[11px] font-medium text-gray-700 pt-1">Turn on outbound calling</div>
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        {steps.map((s, i) => {
          // Only a verifiable step can go green (and only when we can confirm it —
          // outboundOk). Provider steps stay neutral/open, with an honest note.
          const done = s.verifiable && outboundOk;
          return (
            <div
              key={s.title}
              className="flex items-start gap-2.5 px-3 py-3 border-b border-gray-100 last:border-b-0"
            >
              <span
                className={`mt-0.5 w-4 h-4 rounded-full shrink-0 flex items-center justify-center text-[9px] font-semibold ${
                  done ? "text-white" : "bg-gray-100 text-gray-400"
                }`}
                style={done ? { background: "#10b981" } : undefined}
              >
                {done ? "✓" : s.verifiable ? i + 1 : "•"}
              </span>
              <div>
                <div className="text-[11.5px] font-medium text-gray-800">{s.title}</div>
                <div className="text-[10.5px] text-gray-500 mt-0.5 leading-relaxed">{s.detail}</div>
                {!s.verifiable && (
                  <div className="text-[10px] text-amber-600 mt-0.5">
                    Configured at the provider — SPRKS can&rsquo;t check this.
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="text-[10px] text-gray-400 leading-relaxed">
        These steps need your provider + owner access, so they&rsquo;re done outside SPRKS. SPRKS shows
        the honest state above and only lets a call-back dial once your extension is online and
        outbound is enabled — never a dead button, never a fake &ldquo;on&rdquo;.
      </div>
    </section>
  );
}

/* ─── Honest line-status card ─── */
function LineStatusCard({
  status,
  loading,
  onRefresh,
}: {
  status: VoiceLineStatus | null;
  loading: boolean;
  onRefresh: () => void;
}) {
  let dot = "#9ca3af"; // gray default
  let label = "Checking line status…";
  let detail = "";

  if (!loading && status) {
    if (!status.configured) {
      dot = "#9ca3af";
      label = "Status unavailable";
      detail =
        "SPRKS isn't connected to its database here, so the live call status can't be read.";
    } else if (!status.available) {
      dot = "#9ca3af";
      label = "Couldn't check just now";
      detail = "The call history couldn't be read this moment. Try again.";
    } else if (status.live) {
      dot = "#10b981"; // emerald
      label = "Receiving real calls";
      detail = `${status.realCallCount} real ${
        status.realCallCount === 1 ? "call" : "calls"
      } logged${status.lastRealCallAt ? ` · last ${relTime(status.lastRealCallAt)}` : ""}.`;
    } else {
      dot = "#f59e0b"; // amber
      label = "Not live yet — no real calls";
      detail =
        "Real calls appear here automatically once the two steps below are done. Until then, use a test call to exercise the flow.";
    }
  }

  return (
    <div className="bg-white border border-gray-200 rounded-lg px-3 py-3">
      <div className="flex items-center gap-2">
        <span style={{ color: channelMeta.voice.hex }} className="shrink-0">
          {channelMeta.voice.icon}
        </span>
        <span
          className="w-2.5 h-2.5 rounded-full shrink-0"
          style={{ background: dot, animation: loading ? "vmPulse 1s ease-in-out infinite" : undefined }}
        />
        <span className="text-[12px] font-semibold text-gray-800 flex-1">{label}</span>
        <button
          onClick={onRefresh}
          disabled={loading}
          className="text-[10.5px] px-2 py-1 rounded border border-gray-200 hover:bg-gray-50 text-gray-500 transition-colors disabled:opacity-50"
        >
          {loading ? "Checking…" : "Refresh"}
        </button>
      </div>
      {detail && (
        <div className="text-[11px] text-gray-500 mt-1.5 leading-relaxed">{detail}</div>
      )}
      {!loading && status?.available && status.simulatedCount > 0 && (
        <div className="text-[10px] text-gray-400 mt-1">
          {status.simulatedCount} test{" "}
          {status.simulatedCount === 1 ? "call" : "calls"} logged (not counted as
          real).
        </div>
      )}
      <style>{`@keyframes vmPulse{0%,100%{opacity:1}50%{opacity:.35}}`}</style>
    </div>
  );
}

/* ─── Where each call rule is set — an honest map so nobody hunts for a control
   SPRKS doesn't own. Today the ring count / no-answer / voicemail rules live in the
   phone system's own panel; SPRKS owns who answers, hours, and the team fallback.
   When the programmable-voice layer lands, the "phone system" column moves in here. ─── */
function CallRulesGuide() {
  const here = [
    "Who answers each brand line",
    "Your working hours",
    "Who it falls back to when you're off",
  ];
  const provider = [
    "How many times a call rings",
    "What happens when no one answers",
    "Voicemail",
  ];
  return (
    <section className="space-y-2">
      <div className="text-[12px] font-semibold text-gray-800">Where your call rules are set</div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div className="bg-white border border-gray-200 rounded-lg p-3">
          <div className="text-[11.5px] font-medium text-gray-800">Set here in SPRKS</div>
          <ul className="mt-1.5 space-y-1">
            {here.map((t) => (
              <li key={t} className="flex items-start gap-1.5 text-[11px] text-gray-600">
                <span className="mt-1 w-1 h-1 rounded-full bg-emerald-500 shrink-0" />
                {t}
              </li>
            ))}
          </ul>
        </div>
        <div className="bg-white border border-gray-200 rounded-lg p-3">
          <div className="text-[11.5px] font-medium text-gray-800">Set in your phone system</div>
          <ul className="mt-1.5 space-y-1">
            {provider.map((t) => (
              <li key={t} className="flex items-start gap-1.5 text-[11px] text-gray-600">
                <span className="mt-1 w-1 h-1 rounded-full bg-gray-300 shrink-0" />
                {t}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="text-[10px] text-gray-400 leading-relaxed">
        Ring count, no-answer handling and voicemail are configured in your phone
        system&rsquo;s own control panel (phone.systems) — SPRKS doesn&rsquo;t change those yet.
        It does decide whose screen the call rings, based on the people and hours you set here.
      </div>
    </section>
  );
}

/* ─── Go-live checklist — the two owner-only setup steps ─── */
function GoLiveChecklist({ live }: { live: boolean }) {
  const steps = [
    {
      title: "Add the security key on the call server",
      detail:
        "In the worker hosting settings, set the call-events security key, then redeploy. This lets only your phone provider deliver calls to SPRKS.",
    },
    {
      title: "Point your phone provider at SPRKS",
      detail:
        "In DIDWW → Call Events API → Voice IN, set the endpoint to the SPRKS call-events address and the matching security key. Real calls start arriving the moment this is saved.",
    },
  ];

  return (
    <section className="space-y-2">
      <div className="text-[12px] font-semibold text-gray-800">Turn on real calls</div>
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        {steps.map((s, i) => (
          <div
            key={i}
            className="flex items-start gap-2.5 px-3 py-3 border-b border-gray-100 last:border-b-0"
          >
            <span
              className={`mt-0.5 w-4 h-4 rounded-full shrink-0 flex items-center justify-center text-[9px] font-semibold ${
                live ? "text-white" : "bg-gray-100 text-gray-400"
              }`}
              style={live ? { background: "#10b981" } : undefined}
            >
              {live ? "✓" : i + 1}
            </span>
            <div>
              <div className="text-[11.5px] font-medium text-gray-800">{s.title}</div>
              <div className="text-[10.5px] text-gray-500 mt-0.5 leading-relaxed">
                {s.detail}
              </div>
            </div>
          </div>
        ))}
      </div>
      <div className="text-[10px] text-gray-400 leading-relaxed">
        These two steps need your provider + hosting logins, so they're done by
        you, not from inside SPRKS. SPRKS can't see that config directly — it
        confirms the line is live the honest way: by the first real call landing.
      </div>
    </section>
  );
}

function TestRow({
  title,
  hint,
  onClick,
  last,
}: {
  title: string;
  hint: string;
  onClick: () => void;
  last?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`w-full text-left px-3 py-2.5 hover:bg-gray-50 transition-colors flex items-center gap-2 ${
        last ? "" : "border-b border-gray-100"
      }`}
    >
      <span style={{ color: channelMeta.voice.hex }} className="shrink-0 opacity-70">
        {channelMeta.voice.icon}
      </span>
      <span className="text-[12px] text-gray-700 truncate flex-1">{title}</span>
      <span className="text-[10px] text-gray-400 shrink-0">{hint}</span>
    </button>
  );
}
