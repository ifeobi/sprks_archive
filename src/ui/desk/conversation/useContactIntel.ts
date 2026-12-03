"use client";

/* Contact intelligence — the read layer behind the conversation rail's
 * Profile section.
 *
 * Two kinds of signal, kept honestly separate:
 *
 *   1. ACTIVITY FACTS (`buildContactActivity`) — derived live from the
 *      real messages already in DeskStore (count, first/last contact,
 *      channels used). No backend dependency: these are true the moment
 *      a real conversation loads, today.
 *
 *   2. AI ENRICHMENT (`useContactIntel`) — the worker-computed dossier
 *      (personal context, green/red flags), payment signal, and reply
 *      cadence. These are read from Supabase. When the worker hasn't
 *      generated them yet the reads return null/empty and the UI shows an
 *      honest "not analysed yet" state — never a fabricated number.
 *
 *      The dossier follows the SENDER, not the DB row: pass a conversationUuid
 *      and an unlinked sender (no contact_id) still resolves its provisional,
 *      conversation-keyed profile. Payment + cadence stay contact-only. */

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { makeSharedRead } from "@/lib/supabase/sharedRead";

/* ─── 1. Activity facts (real today, from the message store) ─── */

export type ContactActivity = {
  messageCount: number;
  /** ISO of the newest *inbound* message — the last time we actually heard
   *  from the contact. Outbound seller replies and internal/AI notes don't
   *  count (otherwise "last heard" would lie). Null if never heard from. */
  lastActiveAt: string | null;
  /** ISO of the oldest message across this contact's threads, or null. */
  firstAt: string | null;
  /** Distinct channel codes seen, in first-seen order (e.g. ["email","whatsapp"]). */
  channels: string[];
};

type MessageLike = { createdAt?: string; channel?: string; direction?: string };

/** Pure projection over real messages — no clock, no network. Caller
 *  passes the contact's messages (DeskStore already has them). */
export function buildContactActivity(messages: MessageLike[]): ContactActivity {
  let lastActiveAt: string | null = null;
  let firstAt: string | null = null;
  const channels: string[] = [];
  for (const m of messages) {
    const at = typeof m.createdAt === "string" ? m.createdAt : "";
    if (at) {
      /* "last heard" must mean the last time the CONTACT reached out, so only
         inbound ("in") messages move it. Outbound seller replies ("out") and
         internal/AI notes ("internal") must not make the card claim we heard
         from them — same rule the rail's inbound/cadence reads use. */
      if (m.direction === "in" && (!lastActiveAt || at > lastActiveAt)) lastActiveAt = at;
      if (!firstAt || at < firstAt) firstAt = at;
    }
    const ch = typeof m.channel === "string" ? m.channel : "";
    /* Skip internal/AI lanes — they aren't "the contact's channels". */
    if (ch && ch !== "ai" && ch !== "manual" && !channels.includes(ch)) {
      channels.push(ch);
    }
  }
  return { messageCount: messages.length, lastActiveAt, firstAt, channels };
}

const CHANNEL_LABEL: Record<string, string> = {
  email: "Email",
  whatsapp: "WhatsApp",
  wa: "WhatsApp",
  sms: "SMS",
  livechat: "Live chat",
  voice: "Voice",
  instagram: "Instagram",
  telegram: "Telegram",
};

export function formatChannels(channels: string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of channels) {
    const label = CHANNEL_LABEL[c] ?? c.charAt(0).toUpperCase() + c.slice(1);
    if (!seen.has(label)) {
      seen.add(label);
      out.push(label);
    }
  }
  return out.join(" · ");
}

/** "today" / "3d ago" / "2mo ago" / "2y ago" from an ISO timestamp.
 *  `now` is injectable for tests; defaults to the current time. */
export function formatLastHeard(iso: string | null, now: number = Date.now()): string {
  if (!iso) return "—";
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "—";
  const mins = Math.max(0, Math.floor((now - then) / 60000));
  if (mins < 60) return mins <= 1 ? "just now" : `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return days <= 1 ? "yesterday" : `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  const years = Math.floor(days / 365);
  return `${years}y ago`;
}

export function yearOf(iso: string | null): string | null {
  if (!iso) return null;
  const y = new Date(iso).getFullYear();
  return Number.isFinite(y) ? String(y) : null;
}

/* ─── 2. AI enrichment (worker-computed; honest-empty until it runs) ─── */

export type ContactAiProfile = {
  /** One-line "who they are" — e.g. "Supplier · Antwerp · ~3 yrs". */
  headline: string;
  /** 3-5 glanceable insight bullets (background, context, key insights).
   *  Deliberately NOT a detailed dossier (Ife 2026-06-03). */
  highlights: string[];
  generatedAt: string | null;
  messagesSeen: number | null;
  /** True when these highlights came from the conversation-keyed provisional
   *  row (an unlinked sender) rather than a linked contact's card. */
  provisional: boolean;
};

export type ContactPayment = {
  score: number | null;
  avgDaysToPay: number | null;
  sampleSize: number;
  /** What avgDaysToPay measures: "issue" = legacy issue→paid lag (flat-30
   *  worker job); "due" = Contact-Intel lag vs the DUE date (terms-aware,
   *  negative = pays early). Renderers must word the chip accordingly. */
  basis: "issue" | "due";
};

export type ContactCadence = {
  channel: string;
  typicalLagMinutes: number;
  p25LagMinutes: number;
  p75LagMinutes: number;
  computedFromN: number;
};

export type ContactIntelResult = {
  loading: boolean;
  profile: ContactAiProfile | null;
  payment: ContactPayment | null;
  cadence: ContactCadence[];
  /** True once the reads have completed at least once (so the UI can tell
   *  "still loading" apart from "loaded, nothing there yet"). */
  loaded: boolean;
  error: string | null;
  reload: () => void;
};

type ProfileRow = {
  profile_json: unknown;
  generated_at: string | null;
  messages_seen: number | null;
};
type PaymentRow = {
  payment_score: number | null;
  payment_avg_days_to_pay: number | null;
  payment_sample_size: number | null;
};
type CadenceDbRow = {
  channel: string;
  typical_lag_minutes: number;
  p25_lag_minutes: number;
  p75_lag_minutes: number;
  computed_from_n: number;
};

function asStrArr(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0) : [];
}

/* The raw reads behind the dossier, bundled so the rail can share ONE result
   across the two/three times useContactIntel re-runs per open (contactUuid +
   conversationUuid resolve on different renders; StrictMode double-mount). Before
   this, each run fired contact_profiles / contacts / cadence / snapshots again. */
type IntelBundle = {
  profRow: ProfileRow | null;
  provisional: boolean;
  payData: PaymentRow | null;
  payBasis: "issue" | "due";
  cadData: CadenceDbRow[];
  firstErr: { message: string } | null;
};

/* Single-flight + short TTL keyed by the identity pair; reload() forces. */
const sharedIntel = makeSharedRead<IntelBundle>(6000);

async function fetchIntelBundle(
  contactUuid: string | null,
  conversationUuid: string | null,
): Promise<IntelBundle> {
  const sb = supabase();

  /* Profile: prefer the linked contact's aggregate dossier; fall back to the
     provisional, conversation-keyed dossier for an unlinked sender — and for the
     brief window right after linking, before the contact profile has been
     (re)built. Profiling follows the sender, not the DB row. */
  let profRow: ProfileRow | null = null;
  let profErr: { message: string } | null = null;
  let provisional = false;
  if (contactUuid) {
    const r = await sb
      .from("contact_profiles")
      .select("profile_json, generated_at, messages_seen")
      .eq("contact_id", contactUuid)
      .maybeSingle();
    profRow = (r.data as ProfileRow | null) ?? null;
    profErr = r.error;
  }
  if (!profRow && conversationUuid) {
    const r = await sb
      .from("contact_profiles")
      .select("profile_json, generated_at, messages_seen")
      .eq("conversation_id", conversationUuid)
      .maybeSingle();
    profRow = (r.data as ProfileRow | null) ?? null;
    profErr = profErr ?? r.error;
    /* Provisional = a genuinely unlinked sender. If contactUuid is set we only
       fell back to the conversation row in the brief gap before the
       contact-aggregate profile rebuilds — transitional, not "unlinked". */
    provisional = Boolean(profRow) && !contactUuid;
  }

  /* Payment + cadence are contact-keyed only — an unlinked sender has no
     contacts row, so these stay honestly empty until the thread is linked. */
  let payData: PaymentRow | null = null;
  let payBasis: "issue" | "due" = "issue";
  let cadData: CadenceDbRow[] = [];
  let payErr: { message: string } | null = null;
  let cadErr: { message: string } | null = null;
  if (contactUuid) {
    const [payRes, cadRes, snapRes] = await Promise.all([
      sb
        .from("contacts")
        .select("payment_score, payment_avg_days_to_pay, payment_sample_size")
        .eq("id", contactUuid)
        .maybeSingle(),
      sb
        .from("contact_cadence_profiles")
        .select("channel, typical_lag_minutes, p25_lag_minutes, p75_lag_minutes, computed_from_n")
        .eq("contact_id", contactUuid),
      /* Contact-Intel snapshot (terms-aware, allocation-true) — preferred over
         the legacy flat-30 columns so the rail and the contact page can never
         show two different payment reads for one person. */
      sb
        .from("contact_metric_snapshots")
        .select("payment_score, avg_lag_vs_due_days, settled_invoices, computed_at")
        .eq("contact_id", contactUuid)
        .order("computed_at", { ascending: false })
        .limit(6),
    ]);
    payData = (payRes.data as PaymentRow | null) ?? null;
    cadData = (cadRes.data as CadenceDbRow[] | null) ?? [];
    payErr = payRes.error;
    cadErr = cadRes.error;
    /* Newest snapshot with a real score wins (entities with too little settled
       history carry null and must not mask a scored entity). */
    const snaps = (snapRes.data ?? []) as Array<{
      payment_score: number | null;
      avg_lag_vs_due_days: number | string | null;
      settled_invoices: number | null;
    }>;
    const scored = snaps.find((s) => s.payment_score != null);
    if (scored) {
      payBasis = "due";
      const lag = scored.avg_lag_vs_due_days;
      const lagNum = typeof lag === "string" ? parseFloat(lag) : lag;
      payData = {
        payment_score: scored.payment_score,
        payment_avg_days_to_pay: Number.isFinite(lagNum as number) ? (lagNum as number) : null,
        payment_sample_size: scored.settled_invoices ?? 0,
      };
    }
  }

  return {
    profRow,
    provisional,
    payData,
    payBasis,
    cadData,
    firstErr: profErr || payErr || cadErr,
  };
}

/**
 * @param contactUuid      the linked contact (null/undefined for unlinked threads)
 * @param conversationUuid the conversation — lets an unlinked sender resolve its
 *                         provisional, conversation-keyed dossier, and bridges the
 *                         gap right after linking before the contact-aggregate
 *                         profile has been rebuilt.
 */
export function useContactIntel(
  contactUuid: string | null | undefined,
  conversationUuid?: string | null | undefined,
): ContactIntelResult {
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [profile, setProfile] = useState<ContactAiProfile | null>(null);
  const [payment, setPayment] = useState<ContactPayment | null>(null);
  const [cadence, setCadence] = useState<ContactCadence[]>([]);
  const [error, setError] = useState<string | null>(null);

  /* Monotonic request token. Each load() bumps it; a resolved request only
     writes state if it's still the latest. Stops a slow read for a
     previously-open contact from landing on top of the contact now shown
     (out-of-order resolution after a fast contact switch). */
  const reqRef = useRef(0);

  const load = useCallback(async (force = false) => {
    const token = ++reqRef.current;
    setError(null);
    if ((!contactUuid && !conversationUuid) || !supabaseConfigured()) {
      setProfile(null);
      setPayment(null);
      setCadence([]);
      /* Clear any spinner left running by a now-superseded in-flight read —
         switching to a no-identity conversation must still settle loading, or
         the rail's honest empty state never shows for that conversation. */
      setLoading(false);
      setLoaded(true);
      return;
    }
    setLoading(true);
    try {
      /* ONE shared read for the whole bundle — the rail's repeat mounts / re-runs
         for the same identity ride this instead of refetching. reload() forces. */
      const { profRow, provisional, payData, payBasis, cadData, firstErr } =
        await sharedIntel(
          `${contactUuid ?? ""}|${conversationUuid ?? ""}`,
          () => fetchIntelBundle(contactUuid ?? null, conversationUuid ?? null),
          { force },
        );

      /* A newer load started while this one was in flight (the rail switched
         contact) — drop these results so a stale read can't overwrite the
         contact now shown. */
      if (token !== reqRef.current) return;

      /* Profile — the row may simply not exist yet (worker hasn't run). */
      if (profRow) {
        const j = (profRow.profile_json ?? {}) as Record<string, unknown>;
        /* Fall back to the v0 profile shape (personal_context + flags) when
           the newer headline/highlights are absent, so the ~54 profiles
           generated before the shape change still render instead of reading
           "No highlights yet". (Codex ship-gate P2, 2026-06-03.) */
        const headline =
          typeof j.headline === "string" && j.headline.trim()
            ? j.headline
            : typeof j.personal_context === "string"
              ? j.personal_context
              : "";
        let highlights = asStrArr(j.highlights);
        if (highlights.length === 0) {
          highlights = [
            ...asStrArr(j.green_flags),
            ...asStrArr(j.red_flags),
            ...asStrArr(j.preferences),
          ];
        }
        setProfile({
          headline,
          highlights,
          generatedAt: profRow.generated_at ?? null,
          messagesSeen: profRow.messages_seen ?? null,
          provisional,
        });
      } else {
        setProfile(null);
      }

      /* Payment — column exists but is null until the daily job runs. */
      if (payData && (payData.payment_score != null || payData.payment_avg_days_to_pay != null)) {
        setPayment({
          score: payData.payment_score,
          avgDaysToPay: payData.payment_avg_days_to_pay,
          sampleSize: payData.payment_sample_size ?? 0,
          basis: payBasis,
        });
      } else {
        setPayment(null);
      }

      /* Cadence — zero or more per-channel rows. */
      setCadence(
        cadData.map((r) => ({
          channel: r.channel,
          typicalLagMinutes: r.typical_lag_minutes,
          p25LagMinutes: r.p25_lag_minutes,
          p75LagMinutes: r.p75_lag_minutes,
          computedFromN: r.computed_from_n,
        })),
      );

      /* A missing table (migration not yet applied) surfaces as an error
         on that one read — keep the others, note it, stay honest. (firstErr
         comes from the shared bundle.) */
      if (firstErr) {
        console.warn("[useContactIntel] contact read failed:", firstErr.message);
        setError(firstErr.message);
      }
    } catch (e) {
      if (token === reqRef.current) {
        const msg = e instanceof Error ? e.message : String(e);
        console.warn("[useContactIntel] contact read threw:", msg);
        setError(msg);
      }
    } finally {
      /* Only the latest request settles the flags — a superseded one bailed
         above and must not clear the spinner for the contact now loading. */
      if (token === reqRef.current) {
        setLoading(false);
        setLoaded(true);
      }
    }
  }, [contactUuid, conversationUuid]);

  useEffect(() => {
    /* Identity switched — clear the previous dossier immediately so the rail
       can't show A's AI read / payment chips under B while B loads.
       (Manual reload() keeps its data in place; only an identity change clears.) */
    setProfile(null);
    setPayment(null);
    setCadence([]);
    setError(null);
    setLoaded(false);
    void load();
  }, [load]);

  /* Manual refresh FORCES past the shared cache (a stale dossier after the
     worker regenerates it, or an explicit "refresh"). */
  const reload = useCallback(() => {
    void load(true);
  }, [load]);

  return { loading, profile, payment, cadence, loaded, error, reload };
}

/** Format a median reply lag (minutes) into a human hint: "~2h", "~35m",
 *  "~3d". Used for the reply-rhythm chip. */
export function formatReplyLag(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return "—";
  if (minutes < 90) return `~${Math.round(minutes / 5) * 5 || 5}m`;
  const hrs = minutes / 60;
  if (hrs < 36) return `~${Math.round(hrs)}h`;
  const days = hrs / 24;
  return `~${Math.round(days)}d`;
}
