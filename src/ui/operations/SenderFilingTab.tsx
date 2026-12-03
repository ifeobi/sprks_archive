"use client";

/* SenderFilingTab — Settings → Automation → Sender filing.
 *
 * The kill-switches + rollout dials for the unlinked-sender autopilot (brief
 * unlinked-sender-autopilot). Values live in app_settings key `inbox.filing`
 * (registry-gated); reads via GET /api/settings/inbox.filing, writes via the
 * PATCH on the same door (validated + non-sensitive). The WORKER reads the
 * same key directly — a toggle here changes worker behaviour on its next
 * sweep (≤2 min), no deploy.
 *
 * Deliberately calm: four switches, one number, one line-list. Each explains
 * itself in plain words; the ask wording is shown verbatim so nobody wonders
 * what "the message" says. */

import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/ui/Toast";
import { ASK_MESSAGES } from "@/lib/identityAsk";

type Filing = {
  autoAskStrangers: boolean;
  autoCreateExtracted: boolean;
  junkAutoPark: boolean;
  askOptOutLines: string[];
  askDailyCap: number;
};

const DEFAULTS: Filing = {
  autoAskStrangers: true,
  autoCreateExtracted: true,
  junkAutoPark: true,
  askOptOutLines: [],
  askDailyCap: 10,
};

function Toggle({
  on,
  disabled,
  onChange,
}: {
  on: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-40 ${
        on ? "bg-emerald-500" : "bg-gray-300"
      }`}
    >
      <span
        className={`inline-block h-4 w-4 rounded-full bg-white shadow transform transition-transform ${
          on ? "translate-x-[18px]" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

function Row({
  title,
  body,
  right,
}: {
  title: string;
  body: string;
  right: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 px-3 py-2.5 border-b border-gray-100 last:border-b-0">
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-gray-900">{title}</div>
        <div className="text-[12px] text-gray-500 mt-0.5">{body}</div>
      </div>
      <div className="shrink-0 pt-0.5">{right}</div>
    </div>
  );
}

export function SenderFilingTab() {
  const toast = useToast();
  const [value, setValue] = useState<Filing>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [linesText, setLinesText] = useState("");
  /* True when the read did not genuinely land (network/parse error, or the
     store reports wired:false) — the shown values are DEFAULTS, not the saved
     config, so we must say so and refuse writes onto an unknown baseline. */
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/settings/inbox.filing")
      /* Do NOT swallow a JSON parse failure — a truncated 200 body must fall
         through to the catch (loadError=true), not silently render defaults. */
      .then(async (r) => ({ ok: r.ok, j: (await r.json()) as { value?: Partial<Filing>; wired?: boolean } }))
      .then(({ ok, j }) => {
        if (cancelled) return;
        const v = { ...DEFAULTS, ...(j.value ?? {}) };
        setValue(v);
        setLinesText((v.askOptOutLines ?? []).join(", "));
        setLoadError(!ok || j.wired === false);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  const patch = useCallback(
    async (p: Partial<Filing>) => {
      if (loadError) {
        toast.show("Can't save — settings didn't load. Reopen the tab first.", "warn");
        return;
      }
      setSaving(true);
      const before = value;
      setValue((v) => ({ ...v, ...p }));
      try {
        const res = await fetch("/api/settings/inbox.filing", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(p),
        });
        const j = (await res.json()) as { ok?: boolean; value?: Partial<Filing>; error?: string };
        if (!res.ok || !j.ok) throw new Error(j.error ?? "save failed");
        if (j.value) setValue({ ...DEFAULTS, ...j.value });
      } catch (err) {
        setValue(before);
        toast.show(`Not saved — ${err instanceof Error ? err.message : "failed"}`, "warn");
      } finally {
        setSaving(false);
      }
    },
    [value, toast, loadError],
  );

  if (loading) {
    return <div className="p-6 text-[12px] text-gray-500">Loading sender filing settings…</div>;
  }

  return (
    <div className="p-4 max-w-2xl space-y-4">
      {loadError && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
          Couldn&apos;t load your saved settings — the values below are defaults, not your real
          configuration. Changes are off until it loads. Reopen this tab to retry.
        </div>
      )}
      <div>
        <div className="text-[14px] font-semibold text-gray-900">Sender filing autopilot</div>
        <div className="text-[12px] text-gray-500 mt-0.5">
          Unknown senders file themselves: exact matches link instantly, senders who said who they
          are get a card (marked unconfirmed), likely matches become one-click suggestions — and
          total strangers get ONE polite question. Everything is undoable in the Reconcile screen.
        </div>
      </div>

      <div className="border border-gray-200 rounded-md bg-white">
        <Row
          title="Ask total strangers who they are"
          body="One WhatsApp message, their language, your line — only when the chat gave nothing, never twice, 2-minute cancel window."
          right={
            <Toggle
              on={value.autoAskStrangers}
              disabled={saving}
              onChange={(next) => void patch({ autoAskStrangers: next })}
            />
          }
        />
        <Row
          title="Create cards from what the chat says"
          body="“This is Priya from Shree Gems” → a new contact marked unconfirmed, thread linked. Never merges into an existing contact."
          right={
            <Toggle
              on={value.autoCreateExtracted}
              disabled={saving}
              onChange={(next) => void patch({ autoCreateExtracted: next })}
            />
          }
        />
        <Row
          title="Park junk senders automatically"
          body="Verification robots, blasts, system mail — parked out of the way, reversible, and a human un-park sticks."
          right={
            <Toggle
              on={value.junkAutoPark}
              disabled={saving}
              onChange={(next) => void patch({ junkAutoPark: next })}
            />
          }
        />
        <Row
          title="Daily ask limit"
          body="Calm rollout: at most this many strangers get asked per day, across all lines."
          right={
            <input
              type="number"
              min={1}
              max={50}
              value={value.askDailyCap}
              disabled={saving}
              onChange={(e) => {
                const n = Math.max(1, Math.min(50, Math.round(Number(e.target.value) || 1)));
                setValue((v) => ({ ...v, askDailyCap: n }));
              }}
              onBlur={() => void patch({ askDailyCap: value.askDailyCap })}
              className="w-16 px-2 py-1 text-[13px] tabular-nums border border-gray-200 rounded text-right focus:outline-none focus:border-gray-400"
            />
          }
        />
        <Row
          title="Never ask on these lines"
          body="WhatsApp line ids, comma-separated — asks stay off for them (everything else still runs)."
          right={
            <input
              type="text"
              value={linesText}
              disabled={saving}
              placeholder="line id, line id"
              onChange={(e) => setLinesText(e.target.value)}
              onBlur={() =>
                void patch({
                  askOptOutLines: linesText
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
              className="w-52 px-2 py-1 text-[12px] border border-gray-200 rounded focus:outline-none focus:border-gray-400"
            />
          }
        />
      </div>

      <div className="border border-gray-200 rounded-md bg-gray-50/60 p-3">
        <div className="text-[11px] uppercase tracking-wider text-gray-400 mb-1">
          The exact message strangers receive
        </div>
        <div className="text-[13px] text-gray-800 leading-relaxed">“{ASK_MESSAGES.en}”</div>
        <div className="text-[11px] text-gray-500 mt-1.5">
          Sent in the sender&apos;s own language when we detected one ({Object.keys(ASK_MESSAGES).length}{" "}
          languages baked in), English otherwise. Wording is locked — changing it is a build change, so
          the message can never drift silently.
        </div>
      </div>
    </div>
  );
}
