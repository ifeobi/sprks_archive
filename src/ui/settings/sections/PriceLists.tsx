"use client";

/* Settings → Price Lists.
 *
 * Three tabs:
 *  • Send — get this week's Rapaport PDF (or upload) and send it to the list.
 *  • Participants — who's on the list, their channel (email / WhatsApp / both),
 *    which address/number it goes to, and the shared cover message. Search any
 *    contact and tick them on/off the list; each row shows where it goes.
 *  • History — every past send, expandable to who actually received it.
 *
 * Email goes from redacted@example.invalid, WhatsApp from the SampleTradingCo line, paced
 * one-at-a-time by the worker. The automatic Friday download is switched on
 * separately; this manual path always works and is the fallback.
 *
 * Brief: src/docs/briefs/rapaport-pricelist-robot.md
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Pill } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";
import { useSprksNavigate } from "@/ui/chrome/Chrome";
import { useUndo } from "@/ui/chrome/UndoStore";
import { confirmDialog } from "@/ui/confirm";
import {
  uploadPriceListPdf,
  fetchTodayFromRapaport,
  previewPriceListSend,
  sendPriceList,
  fetchPriceListSends,
  priceListDownloadUrl,
  fetchParticipants,
  searchContactsForList,
  addParticipant,
  removeParticipant,
  snapshotParticipant,
  restoreParticipant,
  setParticipantRapnet,
  setParticipantDestinations,
  addDestination,
  renameDestination,
  fetchSendRecipients,
  verifyPriceListSends,
  type StoredPdf,
  type PriceListSendRow,
  type PriceListParticipant,
  type ContactPick,
  type SendRecipient,
  type SendVerifyCount,
  type PriceChangeHint,
  type ParticipantSnapshot,
  fetchWeekendLines,
  saveWeekendLinesApi,
  type WeekendLinesPayload,
} from "@/lib/priceList/priceListClient";


type Tab = "send" | "participants" | "history";

function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  } catch {
    return iso;
  }
}
function fmtTime(iso: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}
/* "Fri 18 Jul" — weekday + day + month, for the ledger's latest-send header. */
function fmtSentHeader(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  } catch {
    return "";
  }
}
function fmtSize(bytes: number): string {
  if (!bytes) return "—";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
function sendStatusTone(status: string): "blue" | "red" | "gray" | "green" {
  if (status === "sent") return "green";
  if (status === "queued") return "blue";
  if (status === "failed") return "red";
  return "gray";
}
function sendStatusLabel(status: string): string {
  if (status === "sent") return "Sent";
  if (status === "queued") return "Queued";
  if (status === "failed") return "Failed";
  return status;
}
function rcptTone(status: string): "green" | "red" | "blue" | "gray" {
  if (status === "sent") return "green";
  if (status === "failed" || status === "dead") return "red";
  if (status === "queued" || status === "claimed") return "blue";
  return "gray";
}
function rcptLabel(status: string): string {
  /* "Sent" — NOT "Delivered": status='sent' means the worker dispatched it, not
     that it landed in the inbox or got a WhatsApp receipt (signals SPRKS doesn't
     hold). Claiming delivery here would be a fabricated status. */
  if (status === "sent") return "Sent";
  if (status === "failed" || status === "dead") return "Failed";
  if (status === "queued" || status === "claimed") return "Pending";
  return status;
}

/* Initials from a contact name — strips emoji / flags / stars / symbols, then
   takes the first letter of the first and last remaining word. */
function initials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "?";
  const a = words[0][0] ?? "";
  const b = words.length > 1 ? words[words.length - 1][0] : "";
  return (a + b).toUpperCase();
}

function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full bg-gray-100 font-semibold text-gray-500"
      style={{ height: `${size}px`, width: `${size}px`, fontSize: "10px" }}
    >
      {initials(name)}
    </span>
  );
}

const inputCls =
  "w-full text-[12px] px-2.5 py-1.5 border border-gray-200 rounded-md focus:outline-none focus:border-gray-400 bg-white text-gray-900";

export function PriceLists() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("send");

  /* The Send tab's cover message prefills with THIS week's rotating weekend
     line (the same one the Friday auto-send picks). Editing the box only
     overrides that one manual send — the durable store is the pool below.
     It starts EMPTY, not with a hardcoded copy of the default: a blank note
     lets the SERVER resolve the week's line, so a send fired before (or
     without) the prefill can never pin last era's fixed sentence. */
  const [note, setNote] = useState("");
  const [weekendLines, setWeekendLines] = useState<WeekendLinesPayload | null>(null);
  const [linesLoadFailed, setLinesLoadFailed] = useState(false);
  /* The pool DRAFT lives here, not inside the Participants tab — the tabs
     conditionally render, and editor-local state would silently drop unsaved
     edits on every tab switch. `savedLines` is the last server-confirmed pool;
     dirty is DERIVED from the pair (no flag to drift out of sync, no ref —
     the hooks-immutability lint rejects handler-mutated refs here). */
  const [draftLines, setDraftLines] = useState<string[] | null>(null);
  const [savedLines, setSavedLines] = useState<string[] | null>(null);
  /* Parent-level so a mid-save tab switch (which unmounts the editor and its
     local spinner) can't let a second save start and finish out of order. */
  const [saveBusy, setSaveBusy] = useState(false);
  /* Compared as LENGTH-then-CONTENT, not as one joined string (ship gate
     2026-07-27). An empty pool and a pool holding one empty line both join to
     "", so adding the first line to an empty pool — or deleting the last one —
     read as clean and Save stayed disabled on a real edit. */
  const linesDirty =
    draftLines !== null &&
    savedLines !== null &&
    (draftLines.length !== savedLines.length ||
      draftLines.some((l, i) => l !== savedLines[i]));
  useEffect(() => {
    let alive = true;
    fetchWeekendLines()
      .then((p) => {
        if (!alive) return;
        setWeekendLines(p);
        setSavedLines(p.lines);
        setDraftLines((cur) => cur ?? p.lines);
        setNote((cur) => (cur === "" ? p.thisWeeksLine : cur));
      })
      .catch(() => {
        /* Route unreachable / not allowed — flag it so the editor says so
           instead of loading forever. A blank note still sends fine (the
           server resolves the week's line). */
        if (alive) setLinesLoadFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);
  function updateNote(v: string) {
    setNote(v);
  }
  /* Save the current draft. Single-flight (saveBusy rejects re-entry), and the
     server echo is adopted ONLY if nothing was typed while the POST was in
     flight (parent-owned arrays make the closure compare exact) — otherwise
     the newer keystrokes stay and dirty re-derives true. Throws on failure;
     the editor owns the toast. */
  async function saveDraftLines(): Promise<WeekendLinesPayload> {
    if (saveBusy) throw new Error("Still saving — one moment");
    const sent = draftLines;
    const prefillBefore = weekendLines?.thisWeeksLine ?? "";
    if (!sent) throw new Error("Nothing to save yet");
    setSaveBusy(true);
    try {
      const p = await saveWeekendLinesApi(sent);
      setWeekendLines(p);
      setSavedLines(p.lines);
      setDraftLines((cur) => (cur === sent ? p.lines : cur));
      /* Refresh the Send-tab prefill only when the box still holds the OLD
         prefill (or nothing) — a hand-typed override survives the save. */
      setNote((cur) => (cur === "" || cur === prefillBefore ? p.thisWeeksLine : cur));
      return p;
    } finally {
      setSaveBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 leading-relaxed">
        Get this week&apos;s Rapaport list and send it to your people — by email, WhatsApp, or both. It
        can also run by itself every Friday.
      </div>

      <div className="flex items-center gap-5 border-b border-gray-200">
        {([
          ["send", "Send"],
          ["participants", "Participants"],
          ["history", "History"],
        ] as [Tab, string][]).map(([id, lbl]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`relative pb-2 text-[12px] -mb-px transition-colors ${
              tab === id
                ? "text-gray-900 font-medium border-b-2 border-gray-900"
                : "text-gray-500 hover:text-gray-700"
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {tab === "send" && <SendTab note={note} onNote={updateNote} toast={toast} />}
      {tab === "participants" && (
        <ParticipantsTab
          weekendLines={weekendLines}
          draftLines={draftLines}
          linesDirty={linesDirty}
          linesSaving={saveBusy}
          linesLoadFailed={linesLoadFailed}
          onDraftLines={setDraftLines}
          onSaveLines={saveDraftLines}
          toast={toast}
        />
      )}
      {tab === "history" && <HistoryTab toast={toast} />}
    </div>
  );
}

/* ─────────────────────────── Send ─────────────────────────── */

function SendTab({
  note,
  onNote,
  toast,
}: {
  note: string;
  onNote: (v: string) => void;
  toast: ReturnType<typeof useToast>;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [staged, setStaged] = useState<StoredPdf | null>(null);
  const [changeHint, setChangeHint] = useState<PriceChangeHint>(null);
  const [uploading, setUploading] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [sending, setSending] = useState(false);
  const [label, setLabel] = useState("");

  useEffect(() => {
    setLabel(
      `Rapaport Price List — ${new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}`,
    );
  }, []);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    if (file.type && file.type !== "application/pdf") {
      toast.show("Please choose a PDF file.", "warn");
      return;
    }
    setUploading(true);
    try {
      const { attachment, priceChange } = await uploadPriceListPdf(file);
      setStaged(attachment);
      setChangeHint(priceChange);
      toast.show(`Ready to send · ${attachment.filename}`, "success");
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Upload failed", "error");
    } finally {
      setUploading(false);
    }
  }

  async function handleFetchToday() {
    if (fetching || uploading) return;
    setFetching(true);
    try {
      const { attachment, label: fetchedLabel, priceChange } = await fetchTodayFromRapaport();
      setStaged(attachment);
      setChangeHint(priceChange);
      if (fetchedLabel) setLabel(fetchedLabel);
      toast.show(`Got today's list · ${attachment.filename}`, "success");
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Couldn't fetch from Rapaport", "error");
    } finally {
      setFetching(false);
    }
  }

  async function handleSend() {
    if (!staged || sending) return;
    const pdf = staged;
    setSending(true);
    let opened = false;
    try {
      const preview = await previewPriceListSend();
      if (preview.recipientCount === 0) {
        toast.show("No copies to send — add people or pick destinations on the Participants tab.", "warn");
        return;
      }
      const skippedLine =
        preview.skipped.length > 0 ? ` ${preview.skipped.length} will be skipped (missing email / WhatsApp).` : "";
      /* RapNet add-on — the second PDF that flagged people also receive. Shown so Ben
         knows the extra list is going out (each RapNet copy is a real send too). */
      const rapnetLine =
        preview.rapnetCount > 0
          ? ` Plus ${preview.rapnetCount} RapNet ${preview.rapnetCount === 1 ? "copy" : "copies"}.`
          : "";
      opened = true;
      /* Count COPIES, not people — a person on 2 emails + 1 number is 3 sends, so
         the confirm must show the true send volume (each copy is a real send + cost). */
      confirmDialog({
        title: `Send ${preview.recipientCount} ${preview.recipientCount === 1 ? "copy" : "copies"}?`,
        body: `Email: ${preview.emailCount} · WhatsApp: ${preview.whatsappCount}. They go out one at a time, spaced like a person.${rapnetLine}${skippedLine}`,
        confirmLabel: "Send now",
        onConfirm: async () => {
          try {
            const idempotencyKey =
              (globalThis.crypto?.randomUUID?.() as string | undefined) ??
              `pl-${Date.now()}-${Math.round(Math.random() * 1e9)}`;
            const r = await sendPriceList({ idempotencyKey, attachment: pdf, label, note });
            if (!r.ok) {
              toast.show(r.error || "Send failed", "error");
              return;
            }
            if (r.alreadySent) {
              toast.show("Already sent — no duplicate went out.", "info");
            } else if (r.rapnetWarning || r.finalizeWarning) {
              /* Partial success — the Rapaport list DID go out, but a secondary step
                 didn't complete (flagged recipients missed the RapNet add-on, or the
                 archive row didn't finalize). Surface it LOUD (warn), never a green
                 success toast, so the operator learns exactly what didn't happen. */
              toast.show(
                `Sent · ${r.recipientCount} ${r.recipientCount === 1 ? "copy" : "copies"} (${r.emailCount} email · ${r.whatsappCount} WhatsApp) — ${r.rapnetWarning ?? r.finalizeWarning}`,
                "warn",
              );
            } else {
              toast.show(
                `Queued · ${r.recipientCount} ${r.recipientCount === 1 ? "copy" : "copies"} (${r.emailCount} email · ${r.whatsappCount} WhatsApp)${
                  r.rapnetCount > 0 ? ` + ${r.rapnetCount} RapNet` : ""
                }`,
                "success",
              );
            }
            setStaged(null);
            setChangeHint(null);
          } finally {
            setSending(false);
          }
        },
        onCancel: () => setSending(false),
      });
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Couldn't prepare the send", "error");
    } finally {
      if (!opened) setSending(false);
    }
  }

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
      <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Send this week&apos;s list</div>

      <div>
        <div className="text-[11px] text-gray-500 mb-1">Subject / title</div>
        <input type="text" value={label} onChange={(e) => setLabel(e.target.value)} className={inputCls} />
      </div>
      <div>
        <div className="text-[11px] text-gray-500 mb-1">
          Cover message (sent with the PDF — prefilled with this week&apos;s line, edit to override this send)
        </div>
        <textarea
          value={note}
          onChange={(e) => onNote(e.target.value)}
          rows={2}
          placeholder="Left empty, this week's weekend line is used."
          className={`${inputCls} resize-none`}
        />
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <button
          onClick={() => void handleFetchToday()}
          disabled={fetching || uploading || sending}
          className="px-2.5 py-1.5 text-[11px] font-medium text-white bg-gray-900 hover:bg-gray-800 rounded-md disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {fetching ? "Fetching from Rapaport…" : "Get today's list from Rapaport"}
        </button>
        <span className="text-[10px] text-gray-400">or</span>
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading || sending || fetching}
          className="px-2.5 py-1.5 text-[11px] font-medium text-gray-700 border border-gray-200 rounded-md hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {uploading ? "Uploading…" : staged ? "Choose a different PDF" : "Upload PDF"}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf"
          className="sr-only"
          onChange={(e) => {
            void handleFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        {staged && (
          <span className="text-[11px] text-gray-600 inline-flex items-center gap-1.5">
            <Pill t="green">PDF ready</Pill>
            <span className="text-gray-700">{staged.filename}</span>
            <span className="text-gray-400 tabular-nums">{fmtSize(staged.sizeBytes)}</span>
          </span>
        )}
      </div>

      {/* Change-stamp preview — advisory; the real stamp is frozen server-side at
          send time. Nothing shows when there's no baseline or the PDF text can't be
          read confidently (we never guess "No Change"). */}
      {staged && changeHint && (
        <div className="text-[11px] flex items-center gap-1.5">
          {changeHint === "changed" ? (
            <>
              <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide bg-amber-100 text-amber-700">
                Change!
              </span>
              <span className="text-gray-500">Prices changed since last week — the subject will say [CHANGE!]</span>
            </>
          ) : (
            <>
              <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide bg-gray-100 text-gray-500">
                No change
              </span>
              <span className="text-gray-500">Identical to last week — the subject will say [No Change]</span>
            </>
          )}
        </div>
      )}

      <div className="flex items-center gap-2 pt-1">
        <button
          onClick={() => void handleSend()}
          disabled={!staged || sending}
          className="px-4 py-1.5 text-[12px] font-medium text-white bg-gray-900 hover:bg-gray-800 rounded-md transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {sending ? "Preparing…" : "Send to list"}
        </button>
        <span className="text-[10px] text-gray-400">You&apos;ll see the recipient count to confirm before anything sends.</span>
      </div>
    </div>
  );
}

/* ─────────────────────────── Participants ─────────────────────────── */

/* Reachable = at least one chosen destination (email or WhatsApp). The chips ARE
   the selection the server send uses (one copy each), so "won't be reached" here
   means Friday would send nothing — never a false alarm or a false all-clear. */
function isReachable(p: PriceListParticipant): boolean {
  return p.emailDests.length > 0 || p.phoneDests.length > 0;
}

/* A soft, honest "check this" flag for a number that can't be a WhatsApp handle
   (letters, or a digit count outside the E.164 range). NOT a verified/bounced
   signal — SPRKS holds none, so we never fake one. */
function looksSendableNumber(n: string): boolean {
  /* Any letter ⇒ not a phone number (e.g. "abc12345678" — stripping non-digits
     would otherwise leave 8 valid-looking digits and hide the problem). */
  if (/\p{L}/u.test(n)) return false;
  const digits = n.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15;
}

/* Soft "check this" flag for an address that can't be a working email — exactly
   one @, a non-empty local part, and a dotted domain. Same honest spirit as the
   number check: it only catches the obviously-broken (missing @, no domain dot,
   a trailing dot), never claims an address is verified or deliverable. */
function looksSendableEmail(e: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@.]+$/.test(e.trim());
}

/* Show the company only when it ADDS information — drop it when it's the same as
   the name, or one contains the other (a person named "RM Diamonds" at company
   "RM Diamonds" reads twice for nothing). Keeps the tighter row from repeating
   itself. */
function displayCompany(name: string, company: string | null): string | null {
  const n = name.trim().toLowerCase();
  const c = (company ?? "").trim().toLowerCase();
  if (!c || c === n) return null;
  if (n.includes(c) || c.includes(n)) return null;
  return company;
}

function normHandle(h: string, channel: string): string {
  return channel === "whatsapp" || channel === "phone" ? h.replace(/\s+/g, "") : h.trim().toLowerCase();
}

/** One person's outcome on the most recent send — sourced from the same per-copy
    event log as History. null = they weren't on that send. Honest: "Sent" =
    dispatched, never "Delivered". */
export interface LastSendOutcome {
  label: string;
  tone: "green" | "red" | "blue";
  title: string;
}

/* Match the latest send's per-copy rows back to each participant by handle, and
   fold their copies into one chip: all sent → "✓ 08:03", some sent → "2/3 ✓",
   any failed → "failed", still going → "pending". A person with no copies on that
   send gets no chip. Best-effort handle match (same normalization the send uses);
   a since-removed destination just won't match, which is fine. */
function computeLastSendOutcomes(
  people: PriceListParticipant[],
  rows: SendRecipient[],
  sendDate: string,
): Map<string, LastSendOutcome> {
  const out = new Map<string, LastSendOutcome>();
  if (rows.length === 0) return out;
  /* handle → uuid, over every address/number we know for each person. Keyed on the
     row uuid so no-legacy contacts get their last-send chip too. */
  const handleToId = new Map<string, string>();
  for (const p of people) {
    for (const e of p.emailOptions) handleToId.set(normHandle(e, "email"), p.uuid);
    for (const ph of p.phoneOptions) handleToId.set(normHandle(ph, "whatsapp"), p.uuid);
    if (p.primaryEmail) handleToId.set(normHandle(p.primaryEmail, "email"), p.uuid);
    if (p.primaryPhone) handleToId.set(normHandle(p.primaryPhone, "whatsapp"), p.uuid);
  }
  const perPerson = new Map<string, SendRecipient[]>();
  for (const r of rows) {
    const id = handleToId.get(normHandle(r.handle, r.channel));
    if (id == null) continue;
    const arr = perPerson.get(id) ?? [];
    arr.push(r);
    perPerson.set(id, arr);
  }
  const wd = (() => {
    try {
      return new Date(sendDate).toLocaleDateString("en-GB", { weekday: "short" });
    } catch {
      return "";
    }
  })();
  for (const [id, copies] of perPerson) {
    const sent = copies.filter((c) => c.status === "sent");
    const failed = copies.filter((c) => c.status === "failed" || c.status === "dead");
    const pending = copies.filter((c) => c.status === "queued" || c.status === "claimed");
    const when = sent.length ? fmtTime(sent[sent.length - 1].sentAt) : "";
    if (failed.length > 0) {
      out.set(id, {
        label: `${wd} failed`,
        tone: "red",
        title: `${failed.length} of ${copies.length} didn't send`,
      });
    } else if (pending.length > 0) {
      out.set(id, { label: `${wd} sending…`, tone: "blue", title: `${sent.length}/${copies.length} out so far` });
    } else if (sent.length === copies.length && copies.length > 0) {
      out.set(id, {
        label: when ? `${wd} ✓ ${when}` : `${wd} ✓`,
        tone: "green",
        title: `All ${copies.length} sent`,
      });
    } else if (sent.length > 0) {
      out.set(id, { label: `${sent.length}/${copies.length} ✓`, tone: "green", title: `${sent.length} of ${copies.length} sent` });
    }
  }
  return out;
}

/** The last-send verdict for ONE destination (address / number) — so the row can
    show, right beside each address, whether that exact copy landed. Same event log
    as History; keyed per (person uuid → normalized handle). */
export interface DestOutcome {
  tone: "green" | "red" | "blue";
  mark: string;
  time: string;
  title: string;
}

function computeDestOutcomes(
  people: PriceListParticipant[],
  rows: SendRecipient[],
  sendDate: string,
): Map<string, Map<string, DestOutcome>> {
  const out = new Map<string, Map<string, DestOutcome>>();
  if (rows.length === 0) return out;
  const handleToId = new Map<string, string>();
  for (const p of people) {
    for (const e of p.emailOptions) handleToId.set(normHandle(e, "email"), p.uuid);
    for (const ph of p.phoneOptions) handleToId.set(normHandle(ph, "whatsapp"), p.uuid);
    if (p.primaryEmail) handleToId.set(normHandle(p.primaryEmail, "email"), p.uuid);
    if (p.primaryPhone) handleToId.set(normHandle(p.primaryPhone, "whatsapp"), p.uuid);
  }
  const wd = (() => {
    try {
      return new Date(sendDate).toLocaleDateString("en-GB", { weekday: "short" });
    } catch {
      return "";
    }
  })();
  for (const r of rows) {
    const key = normHandle(r.handle, r.channel);
    const uuid = handleToId.get(key);
    if (!uuid) continue;
    let inner = out.get(uuid);
    if (!inner) {
      inner = new Map<string, DestOutcome>();
      out.set(uuid, inner);
    }
    const sent = r.status === "sent";
    const failed = r.status === "failed" || r.status === "dead";
    const pending = r.status === "queued" || r.status === "claimed";
    const when = sent ? fmtTime(r.sentAt) : "";
    const o: DestOutcome = failed
      ? { tone: "red", mark: "✗", time: "", title: `${wd}: didn't send${r.lastError ? ` — ${r.lastError}` : ""}` }
      : pending
        ? { tone: "blue", mark: "…", time: "", title: `${wd}: still sending` }
        : sent
          ? { tone: "green", mark: "✓", time: when, title: when ? `Sent ${wd} ${when}` : `Sent ${wd}` }
          : { tone: "blue", mark: "·", time: "", title: r.status };
    /* Worst-of if the same handle somehow has two copies (failed beats sent). */
    const prev = inner.get(key);
    if (!prev || (prev.tone !== "red" && o.tone === "red")) inner.set(key, o);
  }
  return out;
}

/* One channel's destination chooser — MULTI-select: EVERY address / number on
   the contact, all visible, toggle any subset ON. Each ticked (dark) chip is one
   copy the Friday send delivers; ticking none on a channel = no copy there. The
   primary carries a "primary" tag. A ticked value that's no longer on the contact
   (edited away) still shows, tagged "custom", so a live destination is never
   invisible. An empty candidate list is a clear "nothing on file" flag. */
function DestinationPicker({
  kind,
  options,
  primary,
  selected,
  synced,
  busy,
  onToggle,
  onAdd,
  onRename,
  onOpenContact,
}: {
  kind: "email" | "whatsapp";
  options: string[];
  primary: string | null;
  selected: string[];
  synced: string[];
  busy: boolean;
  onToggle: (value: string) => void;
  onAdd: (value: string) => void;
  onRename: (oldVal: string, newVal: string) => void;
  onOpenContact: () => void;
}) {
  /* Show every candidate, plus any selected value no longer on the contact (so a
     live destination is never hidden). Off-list selections sort last. */
  const offList = selected.filter((s) => !options.includes(s));
  const shown = [...options, ...offList];
  const norm = (v: string) => (kind === "whatsapp" ? v.replace(/\s+/g, "") : v.trim().toLowerCase());
  const syncedSet = new Set(synced.map(norm));
  const isSynced = (v: string) => syncedSet.has(norm(v));

  const [adding, setAdding] = useState(false);
  const [addText, setAddText] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const placeholder = kind === "email" ? "name@…" : "+32 …";

  function commitAdd() {
    const v = addText.trim();
    if (v) onAdd(v);
    setAddText("");
    setAdding(false);
  }
  function commitEdit(orig: string) {
    const v = editText.trim();
    if (v && v !== orig) onRename(orig, v);
    setEditing(null);
    setEditText("");
  }

  return (
    <div className="min-w-0 flex-1">
      <div className="text-[9px] font-semibold uppercase tracking-wider text-gray-400 mb-1">
        {kind === "email" ? "Email to" : "WhatsApp to"}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {shown.length === 0 && !adding ? (
          <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-medium text-amber-700">
            No {kind === "email" ? "email address" : "number"} on file
          </span>
        ) : null}

        {shown.map((opt) => {
          if (editing === opt) {
            return (
              <span key={`edit:${opt}`} className="inline-flex items-center gap-1">
                <input
                  autoFocus
                  value={editText}
                  disabled={busy}
                  onChange={(e) => setEditText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitEdit(opt);
                    if (e.key === "Escape") {
                      setEditing(null);
                      setEditText("");
                    }
                  }}
                  onBlur={() => commitEdit(opt)}
                  className="w-40 rounded-md border border-gray-400 px-2 py-1 text-[10px] focus:outline-none"
                />
              </span>
            );
          }
          const isSel = selected.includes(opt);
          const isPrimary = primary === opt;
          const isOffList = !options.includes(opt);
          const syncedVal = isSynced(opt);
          const flag = kind === "whatsapp" ? !looksSendableNumber(opt) : !looksSendableEmail(opt);
          const flagHint = kind === "whatsapp" ? "Doesn't look like a WhatsApp number" : "Doesn't look like an email address";
          return (
            <span key={opt} className="group/chip inline-flex items-center">
              <button
                type="button"
                disabled={busy}
                onClick={() => onToggle(opt)}
                title={isSel ? "Gets a copy — click to remove" : flag ? flagHint : "Click to send a copy here"}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] max-w-full transition-colors ${
                  isSel
                    ? "border-gray-900 bg-gray-900 text-white"
                    : "border-gray-200 bg-white text-gray-600 hover:border-gray-400 hover:bg-gray-50"
                } disabled:cursor-default`}
              >
                {isSel ? <span className="text-[8px]">✓</span> : null}
                <span className="truncate max-w-[180px]">{opt}</span>
                {isPrimary ? (
                  <span className={`text-[8px] uppercase tracking-wide ${isSel ? "text-gray-300" : "text-gray-400"}`}>primary</span>
                ) : isOffList ? (
                  <span className={`text-[8px] uppercase tracking-wide ${isSel ? "text-gray-300" : "text-gray-400"}`}>custom</span>
                ) : null}
                {flag ? (
                  <span className={isSel ? "text-amber-300" : "text-amber-500"} aria-label={flagHint}>
                    ⚠
                  </span>
                ) : null}
              </button>
              {/* Fix affordance: pencil for a hand-typed value (inline edit); a
                  phonebook-synced value can't be edited here (a sync would undo it)
                  so it links to the contact instead. */}
              {syncedVal ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onOpenContact}
                  title="Synced from your phonebook — edit on the contact"
                  className="ml-0.5 opacity-0 group-hover/chip:opacity-100 text-[10px] text-gray-300 hover:text-gray-600 transition-opacity disabled:opacity-0"
                >
                  ↗
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setEditing(opt);
                    setEditText(opt);
                  }}
                  title="Fix a typo"
                  className="ml-0.5 opacity-0 group-hover/chip:opacity-100 text-[10px] text-gray-300 hover:text-gray-600 transition-opacity disabled:opacity-0"
                >
                  ✎
                </button>
              )}
            </span>
          );
        })}

        {/* + add a brand-new address/number */}
        {adding ? (
          <input
            autoFocus
            value={addText}
            disabled={busy}
            placeholder={placeholder}
            onChange={(e) => setAddText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitAdd();
              if (e.key === "Escape") {
                setAddText("");
                setAdding(false);
              }
            }}
            onBlur={commitAdd}
            className="w-40 rounded-md border border-gray-400 px-2 py-1 text-[10px] focus:outline-none"
          />
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => setAdding(true)}
            className="inline-flex items-center gap-1 rounded-md border border-dashed border-gray-300 px-2 py-1 text-[10px] text-gray-400 hover:border-gray-400 hover:text-gray-600 disabled:opacity-40"
          >
            + add
          </button>
        )}
      </div>
    </div>
  );
}


/* The grid template shared by the ledger header + every row, so columns line up:
   Person · Where it goes · actions. "Where it goes" now carries the send status —
   each destination line shows its own mark right-aligned — so status appears ONCE
   per destination. The old "Sends via" badge column and the per-person "Last send"
   chip are gone (that duplicated the status).

   items-CENTER (not start): a person with two destinations grows the row, and the
   name + Edit/✕ sit centred on the whole of it rather than pinned to the first
   line — the discipline that makes a 2-line row read as one row. */
const LEDGER_COLS = "grid grid-cols-[minmax(0,1.3fr)_minmax(0,2fr)_60px] items-center gap-x-3";

/* One destination line — the ledger's line-grid. Every line in "Where it goes"
   is exactly 20px tall (address and mark share the SAME box), so a 2-line row is
   exactly two pitches: 7px pad + N×20 + 7px pad = 34px at one line (the app's
   standard row height), 54px at two. Each mark / new-pill sits in a fixed 60px
   right-hand strip, which is what keeps ✓ 10:06 and ✓ 10:07 aligned under each
   other however long the address beside them is. */
const DEST_LINE = "grid grid-cols-[minmax(0,1fr)_60px] items-center gap-2 min-w-0 h-5";

/* The exact addresses/numbers Friday goes to — ALL of them (a contact with two
   emails + a number shows all three), each stacked on its own line WITH its own
   last-send mark right beside it. This is the ONE place the send status shows now:
   green "✓ 10:03" · red "✗ failed" (hover = provider error) · blue "sending…" · a
   dim "new" pill for a destination that wasn't on the latest send. So Ben sees
   directly where each copy went AND whether it landed, no clicking, no duplicate
   chip. */
function DestStatusMark({ o }: { o: DestOutcome }) {
  const tone = o.tone === "green" ? "text-emerald-600" : o.tone === "red" ? "text-red-600" : "text-blue-500";
  const text = o.tone === "green" ? (o.time ? `✓ ${o.time}` : "✓") : o.tone === "red" ? "✗ failed" : "sending…";
  return (
    <span className={`justify-self-end shrink-0 text-[9px] font-medium tabular-nums ${tone}`} title={o.title}>
      {text}
    </span>
  );
}

/* A destination the latest send didn't include (person added since, or a
   number/address picked after that Friday). It reads as a quiet "new" pill, not
   the old bare dash — a dash next to a green ✓ scanned as something broken, when
   the honest meaning is simply "this one joins the next send". Never a faked ✓;
   only shown once a send exists to compare against. */
function NewDestPill() {
  return (
    <span
      className="justify-self-end shrink-0 rounded border border-gray-200 px-[5px] text-[8.5px] leading-[14px] text-gray-400 whitespace-nowrap"
      title="Joins the next send"
    >
      new
    </span>
  );
}

function WhereItGoes({
  p,
  destStatus,
  hasSend,
}: {
  p: PriceListParticipant;
  destStatus?: Map<string, DestOutcome>;
  hasSend: boolean;
}) {
  const dests = [
    ...p.emailDests.map((v) => ({ kind: "email" as const, v })),
    ...p.phoneDests.map((v) => ({ kind: "whatsapp" as const, v })),
  ];
  if (dests.length === 0) {
    return <span className="text-[10px] font-medium text-amber-600 truncate">Pick an email or number</span>;
  }
  return (
    /* No gap between lines — the pitch lives in each line's own fixed height, so
       N destinations are exactly N × 20px and never drift out of the grid. */
    <span className="flex flex-col min-w-0 text-[11px] text-gray-500">
      {dests.map((d) => {
        const st = destStatus?.get(normHandle(d.v, d.kind));
        /* Per-line sub-grid: address fills, the mark sits in a fixed-width right
           strip, so a person's several destinations keep their marks in one
           straight column — and every line is the same height as the one above. */
        return (
          <span key={`${d.kind}:${d.v}`} className={DEST_LINE} title={d.v}>
            <span className="flex items-center gap-1 min-w-0">
              <span className="text-[9px] text-gray-300 shrink-0">{d.kind === "email" ? "✉" : "✆"}</span>
              <span className="truncate">{d.v}</span>
            </span>
            {st ? <DestStatusMark o={st} /> : hasSend ? <NewDestPill /> : <span />}
          </span>
        );
      })}
    </span>
  );
}

/** One compact ledger row — a register line you scan in a glance: who · where it
    goes AND whether each copy landed · edit/remove. Clicking the row (or Edit) drops
    the FULL multi-destination picker open beneath it, unchanged, so a person with
    several addresses/numbers is edited exactly as before. */
function LedgerRow({
  p,
  busy,
  onToggle,
  onRemove,
  onAdd,
  onRename,
  onOpenContact,
  onToggleRapnet,
  destStatus,
  hasSend,
}: {
  p: PriceListParticipant;
  busy: boolean;
  onToggle: (p: PriceListParticipant, kind: "email" | "whatsapp", value: string) => void;
  onRemove: (p: PriceListParticipant) => void;
  onAdd: (p: PriceListParticipant, kind: "email" | "whatsapp", value: string) => void;
  onRename: (p: PriceListParticipant, kind: "email" | "whatsapp", oldVal: string, newVal: string) => void;
  onOpenContact: (p: PriceListParticipant) => void;
  onToggleRapnet: (p: PriceListParticipant, on: boolean) => void;
  destStatus?: Map<string, DestOutcome>;
  hasSend: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const ok = isReachable(p);
  const showEmail = p.emailOptions.length > 0 || p.emailDests.length > 0;
  const showWa = p.phoneOptions.length > 0 || p.phoneDests.length > 0;
  const hasAnyDetail = showEmail || showWa;
  const company = displayCompany(p.name, p.company);

  /* ESC closes an open editor — the expected way out of anything that opened
     in place. The ONE exception is a text field inside this row's own editor
     (the pencil / "+ add" inputs): those own their Escape to cancel the typing,
     so closing the row underneath them would swallow that. A field anywhere
     else on the page (the add-search box) doesn't hold the row open. */
  const rowRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      const typingInThisEditor =
        (tag === "INPUT" || tag === "TEXTAREA") && !!t && !!rowRef.current && rowRef.current.contains(t);
      if (typingInThisEditor) return;
      setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  return (
    <div ref={rowRef} className={!ok ? "bg-amber-50/30" : ""}>
      {/* The scannable line — grows by exactly one 20px pitch per extra
          destination, so a 2-line row is two lines tall and never a ragged
          block. 7px top/bottom padding keeps a single-line row at the app's
          standard 34px. */}
      <div className={`${LEDGER_COLS} min-h-[34px] py-[7px] px-3 hover:bg-gray-50/60`}>
        {/* Person */}
        <span className="flex items-center gap-2 min-w-0">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${ok ? "bg-emerald-500" : "bg-amber-400"}`}
            title={ok ? "Will be reached" : "Won't be reached"}
          />
          <span className="min-w-0 truncate text-[12px] text-gray-800">
            {p.name}
            {company ? <span className="text-gray-400"> · {company}</span> : null}
          </span>
          {p.rapnetWeekly ? (
            <span
              className="shrink-0 rounded-[3px] border border-gray-200 bg-gray-50 px-1 py-px text-[8.5px] font-semibold leading-none tracking-wide text-gray-500"
              title="Also gets the RapNet price list"
            >
              RN
            </span>
          ) : null}
        </span>
        {/* Where it goes — each destination with its own send status, right-aligned */}
        <WhereItGoes p={p} destStatus={destStatus} hasSend={hasSend} />
        {/* Actions — centred on the WHOLE row (the grid is items-center), never
            pinned to the first line of a multi-destination person. Both keep a
            24px-square hit area while the glyph stays small: the target is
            comfortable, the row stays quiet. The -2px vertical margin lets that
            24px target hang outside the 20px line-grid, so a comfortable button
            never pushes a single-destination row past the standard 34px. */}
        <span className="flex items-center justify-end gap-0.5 -my-0.5">
          <button
            onClick={() => setExpanded((v) => !v)}
            className="grid min-h-[24px] min-w-[24px] place-items-center rounded px-1 text-[10px] text-gray-400 hover:bg-gray-100 hover:text-gray-600"
            title={hasAnyDetail ? "Edit where it goes — Esc closes it" : "Add a contact detail"}
          >
            {expanded ? "Close" : "Edit"}
          </button>
          <button
            onClick={() => onRemove(p)}
            disabled={busy}
            className="grid h-6 w-6 place-items-center rounded text-[11px] text-gray-300 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
            aria-label={`Remove ${p.name}`}
            title="Remove from the list"
          >
            ✕
          </button>
        </span>
      </div>

      {/* Expanded editor — the SAME multi-destination pickers, full width */}
      {expanded ? (
        <div className="px-3 pb-3 pt-1 bg-gray-50/50 border-t border-gray-100">
          {!hasAnyDetail ? (
            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-[11px] text-amber-600">No email or number on file — add one on the contact so they can be reached.</span>
              <button
                onClick={() => onOpenContact(p)}
                className="shrink-0 rounded-md border border-gray-200 px-2 py-0.5 text-[10px] text-gray-500 hover:border-gray-400 hover:bg-white"
              >
                Open contact
              </button>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row gap-x-8 gap-y-3 pt-1">
              {showEmail ? (
                <DestinationPicker
                  kind="email"
                  options={p.emailOptions}
                  primary={p.primaryEmail}
                  selected={p.emailDests}
                  synced={p.syncedEmails}
                  busy={busy}
                  onToggle={(v) => onToggle(p, "email", v)}
                  onAdd={(v) => onAdd(p, "email", v)}
                  onRename={(o, n) => onRename(p, "email", o, n)}
                  onOpenContact={() => onOpenContact(p)}
                />
              ) : null}
              {showWa ? (
                <DestinationPicker
                  kind="whatsapp"
                  options={p.phoneOptions}
                  primary={p.primaryPhone}
                  selected={p.phoneDests}
                  synced={p.syncedPhones}
                  busy={busy}
                  onToggle={(v) => onToggle(p, "whatsapp", v)}
                  onAdd={(v) => onAdd(p, "whatsapp", v)}
                  onRename={(o, n) => onRename(p, "whatsapp", o, n)}
                  onOpenContact={() => onOpenContact(p)}
                />
              ) : null}
            </div>
          )}
          {/* RapNet add-on — one squarish toggle. Sends the separate RapNet price list
              alongside the weekly Rapaport list to this person only. */}
          <div className="mt-3 border-t border-gray-100 pt-2.5">
            <button
              type="button"
              role="switch"
              aria-checked={p.rapnetWeekly}
              disabled={busy}
              onClick={() => onToggleRapnet(p, !p.rapnetWeekly)}
              className="group flex items-center gap-2 text-left disabled:opacity-50"
              title="Send this person the separate RapNet price list too"
            >
              <span
                className={`grid h-4 w-4 place-items-center rounded-[4px] border text-[9px] transition-colors ${
                  p.rapnetWeekly
                    ? "border-emerald-500 bg-emerald-500 text-white"
                    : "border-gray-300 bg-white text-transparent group-hover:border-gray-400"
                }`}
              >
                ✓
              </span>
              <span className="text-[11px] text-gray-600">
                Also sends: <span className="font-medium text-gray-800">RapNet price list</span>
                <span className="text-gray-400"> — the separate average &amp; best-asking list</span>
              </span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ParticipantsTab({
  weekendLines,
  draftLines,
  linesDirty,
  linesSaving,
  linesLoadFailed,
  onDraftLines,
  onSaveLines,
  toast,
}: {
  weekendLines: WeekendLinesPayload | null;
  draftLines: string[] | null;
  linesDirty: boolean;
  linesSaving: boolean;
  linesLoadFailed: boolean;
  onDraftLines: (lines: string[]) => void;
  onSaveLines: () => Promise<WeekendLinesPayload>;
  toast: ReturnType<typeof useToast>;
}) {
  const sprksNavigate = useSprksNavigate();
  const { pushUndo } = useUndo();
  const [people, setPeople] = useState<PriceListParticipant[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ContactPick[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /* Which slice of the roster is shown. "issues" = won't-be-reached OR last send
     failed — the handful that need attention, findable instead of buried. "rapnet" =
     the people who ALSO get the RapNet add-on (only offered as a chip when N>0). */
  const [filter, setFilter] = useState<"all" | "email" | "whatsapp" | "issues" | "rapnet">("all");
  /* Per-person outcome on the most recent send — the last-send chip, from the
     same event log as History. Keyed by contact uuid. */
  const [outcomes, setOutcomes] = useState<Map<string, LastSendOutcome>>(new Map());
  /* Per-DESTINATION outcome on the most recent send — so each address/number in
     "Where it goes" shows its own ✓/✗ right there. Keyed uuid → normHandle. */
  const [destOutcomes, setDestOutcomes] = useState<Map<string, Map<string, DestOutcome>>>(new Map());
  /* Date of the latest send (its ledger row's created_at) — drives the "Sent · Fri
     18 Jul" header AND tells each destination line whether a send exists to compare
     against (so a "not on this send" dash only shows once there IS one). Taken from
     the send row itself, so it stays even if the per-recipient fetch below fails. */
  const [latestSendDate, setLatestSendDate] = useState<string | null>(null);
  /* Next automatic run, computed after mount only (a render-time Date would
     hydration-mismatch). The REAL schedule is the VPS crontab in
     briefs/rapaport-pricelist-robot.md: PRIMARY Friday 05:30 UTC, with 07:00 + 09:00
     UTC fallback slots that only fire if the list isn't out yet. We anchor the display
     to the 05:30 UTC primary, build it as a real UTC instant, then show it in the
     operator's OWN timezone — so a run that already fired never reads as still
     upcoming (the old hard-coded local "Friday 10:00" showed today's run as pending
     for hours after it had actually gone in Brussels). */
  const [nextRun, setNextRun] = useState<string | null>(null);
  useEffect(() => {
    const now = new Date();
    const delta = (5 - now.getUTCDay() + 7) % 7; // 5 = Friday (in UTC)
    const run = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + delta, 5, 30),
    );
    // Primary slot already passed today → roll to next Friday (compares real instants).
    if (run.getTime() <= now.getTime()) run.setUTCDate(run.getUTCDate() + 7);
    setNextRun(
      run.toLocaleString("en-GB", {
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }),
    );
  }, []);

  async function load() {
    setErr(null);
    try {
      const ppl = await fetchParticipants();
      setPeople(ppl);
      /* Latest send: the header date comes from the send ROW (created_at), so it
         shows even if the per-copy fetch below fails — only the per-line marks fall
         back to "—". Fold the per-copy rows into per-destination + per-person
         outcomes. Best-effort — a hiccup just drops the marks, never the list. */
      try {
        const sends = await fetchPriceListSends();
        /* The header date + the per-line marks must come from the newest send that
           actually ENQUEUED copies — not merely the newest ROW of any status. A failed
           week (channel down → a row with 0 recipients) would otherwise stamp "Sent ·
           <that date>" over an all-dash roster. Fall back to null (plain "Sent", no
           dashes) when no send ever enqueued a copy. Taken from the row itself, so it
           stays even if the per-recipient fetch below fails. */
        const latest = sends.find((s) => (s.recipient_count ?? 0) > 0) ?? null;
        setLatestSendDate(latest ? latest.created_at : null);
        if (latest) {
          try {
            const rows = await fetchSendRecipients(latest.id);
            setOutcomes(computeLastSendOutcomes(ppl, rows, latest.created_at));
            setDestOutcomes(computeDestOutcomes(ppl, rows, latest.created_at));
          } catch {
            setOutcomes(new Map());
            setDestOutcomes(new Map());
          }
        } else {
          setOutcomes(new Map());
          setDestOutcomes(new Map());
        }
      } catch {
        setLatestSendDate(null);
        setOutcomes(new Map());
        setDestOutcomes(new Map());
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't load the list");
      setPeople([]);
    }
  }
  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    const qx = query.trim();
    if (!qx) {
      setResults(null);
      return;
    }
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await searchContactsForList(qx);
        if (live) setResults(r);
      } catch {
        if (live) setResults([]);
      }
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query]);

  const memberIds = useMemo(() => new Set((people ?? []).map((p) => p.uuid)), [people]);

  /* ── Take-backs (src/docs/UNDO_STANDARD.md, GREEN tier) ──────────────────
     Every change on this tab is reversible through ONE helper, so the reverse
     is offered the same way everywhere: an "Undo" on the toast that reports the
     change (where the operator is already looking) AND the same closure on the
     undo journal, so the header Undo button / ⌘Z reverse it too. Guarded to run
     once — pressing both doors must not write twice. */
  function offerUndo(opts: {
    id: string;
    label: string;
    message: string;
    tone?: "info" | "success" | "warn" | "error";
    run: () => Promise<void>;
  }) {
    let taken = false;
    const once = () => {
      if (taken) return;
      taken = true;
      void opts.run();
    };
    toast.show(opts.message, opts.tone ?? "info", {
      /* Longer than a plain toast — 3s is not enough to read a name AND decide. */
      durationMs: 8000,
      action: { label: "Undo", onClick: once },
    });
    /* suppressToast: the reverse is a server write that can fail; the closure
       reports its own real outcome instead of a blanket "Undone". */
    pushUndo({ id: opts.id, label: opts.label, suppressToast: true, undo: once });
  }

  /* Put a removed participant back EXACTLY as they were — membership, channel,
     both explicit destination arrays and the RapNet flag, from the snapshot taken
     before the delete. Absolute write, so a double-fire is harmless. */
  async function restoreSnapshot(snap: ParticipantSnapshot, name: string) {
    try {
      await restoreParticipant(snap);
      await load();
      toast.show(`${name} is back on the list`, "success");
    } catch (e) {
      toast.show(e instanceof Error ? e.message : `Couldn't put ${name} back`, "error");
    }
  }

  async function undoAdd(writeId: PriceListParticipant["writeId"], name: string) {
    try {
      await removeParticipant(writeId);
      await load();
      toast.show(`${name} taken back off the list`, "info");
    } catch (e) {
      toast.show(e instanceof Error ? e.message : `Couldn't take ${name} back off`, "error");
    }
  }

  async function toggleMember(p: ContactPick) {
    const on = memberIds.has(p.uuid);
    setBusy(p.uuid);
    try {
      if (on) {
        /* Same action as the row's ✕ — so it gets the same take-back (the
           standard's "one action, two entry points" rule). */
        const existing = (people ?? []).find((x) => x.uuid === p.uuid);
        const snap = existing ? snapshotParticipant(existing) : null;
        await removeParticipant(p.writeId);
        await load();
        if (snap) {
          offerUndo({
            id: `pricelist:remove:${p.uuid}`,
            label: `remove ${p.name} from the price list`,
            message: `${p.name} removed`,
            run: () => restoreSnapshot(snap, p.name),
          });
        } else {
          toast.show(`${p.name} removed from the list`, "info");
        }
      } else {
        await addParticipant(p.writeId);
        await load();
        offerUndo({
          id: `pricelist:add:${p.uuid}`,
          label: `add ${p.name} to the price list`,
          message: `${p.name} added to the list`,
          tone: "success",
          run: () => undoAdd(p.writeId, p.name),
        });
      }
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Couldn't update", "error");
    } finally {
      setBusy(null);
    }
  }

  /* Remove = ONE click, gone immediately, take-back on the toast. The old
     confirm dialog asked before every removal and gave nothing back after —
     a question up front is worse than a reversal after (UNDO_STANDARD: a
     non-financial delete is GREEN, not a two-step confirm). The FULL state is
     snapshotted first so Undo restores membership, channel, both destination
     arrays and the RapNet flag — not just "on the list" again. */
  function remove(p: PriceListParticipant) {
    const snap = snapshotParticipant(p);
    void (async () => {
      setBusy(p.uuid);
      /* Off the roster on the click, before the round-trip — the row must not
         sit there looking undeleted while the write lands. */
      setPeople((prev) => (prev ? prev.filter((x) => x.uuid !== p.uuid) : prev));
      try {
        await removeParticipant(p.writeId);
        await load();
        offerUndo({
          id: `pricelist:remove:${p.uuid}`,
          label: `remove ${p.name} from the price list`,
          message: `${p.name} removed`,
          run: () => restoreSnapshot(snap, p.name),
        });
      } catch (e) {
        /* The write never happened — put the row back rather than leave a
           roster that lies about who's on the list. */
        await load();
        toast.show(e instanceof Error ? e.message : "Couldn't remove", "error");
      } finally {
        setBusy(null);
      }
    })();
  }

  /* RapNet add-on — a reversible toggle. Writes the one column through the
     legacy-id/uuid dispatch, reloads so the RN tag + header count reflect the
     truth, then offers the way back to the previous value. */
  async function toggleRapnet(p: PriceListParticipant, on: boolean) {
    const prev = p.rapnetWeekly;
    setBusy(p.uuid);
    try {
      await setParticipantRapnet(p.writeId, on);
      await load();
      offerUndo({
        id: `pricelist:rapnet:${p.uuid}:${on}`,
        label: on ? `add the RapNet list for ${p.name}` : `stop the RapNet list for ${p.name}`,
        message: on ? `${p.name} also gets the RapNet list` : `RapNet list off for ${p.name}`,
        tone: on ? "success" : "info",
        run: async () => {
          try {
            await setParticipantRapnet(p.writeId, prev);
            await load();
            toast.show(prev ? `RapNet list back on for ${p.name}` : `RapNet list off again for ${p.name}`, "info");
          } catch (e) {
            toast.show(e instanceof Error ? e.message : "Couldn't put the RapNet setting back", "error");
          }
        },
      });
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Couldn't update", "error");
    } finally {
      setBusy(null);
    }
  }

  async function toggleDest(p: PriceListParticipant, kind: "email" | "whatsapp", value: string) {
    /* Toggle this address/number in the participant's CURRENT selection, then save
       the new EXPLICIT array. First tick on a legacy/default channel converts it
       to explicit (its resolved default is the starting set), so a later deselect
       can land on [] = "send none" instead of silently falling back to primary. */
    const current = kind === "email" ? p.emailDests : p.phoneDests;
    const explicit = kind === "email" ? p.emailExplicit : p.phoneExplicit;
    /* The value to put back on Undo: the array as STORED — null when this channel
       was still on the legacy default. Writing [] instead of null would turn
       "send to primary" into "send nothing", which is not what was there. */
    const prev: string[] | null = explicit ? [...current] : null;
    const ticking = !current.includes(value);
    const next = ticking ? [...current, value] : current.filter((v) => v !== value);
    setBusy(p.uuid);
    try {
      await setParticipantDestinations(p.writeId, kind === "email" ? { emails: next } : { phones: next });
      await load();
      offerUndo({
        id: `pricelist:dest:${p.uuid}:${kind}:${value}:${ticking}`,
        label: ticking ? `send to ${value}` : `stop sending to ${value}`,
        message: ticking ? `Sending to ${value}` : `No longer sending to ${value}`,
        run: async () => {
          try {
            await setParticipantDestinations(p.writeId, kind === "email" ? { emails: prev } : { phones: prev });
            await load();
            toast.show(`Put back — ${p.name}`, "info");
          } catch (e) {
            toast.show(e instanceof Error ? e.message : "Couldn't put that back", "error");
          }
        },
      });
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Couldn't update", "error");
    } finally {
      setBusy(null);
    }
  }

  async function addDest(p: PriceListParticipant, kind: "email" | "whatsapp", value: string) {
    setBusy(p.uuid);
    try {
      await addDestination(p, kind, value);
      await load();
      toast.show(`Added — ${value}`, "success");
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Couldn't add that", "error");
    } finally {
      setBusy(null);
    }
  }

  async function renameDest(p: PriceListParticipant, kind: "email" | "whatsapp", oldVal: string, newVal: string) {
    setBusy(p.uuid);
    try {
      await renameDestination(p, kind, oldVal, newVal);
      await load();
      toast.show("Fixed", "success");
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Couldn't update that", "error");
    } finally {
      setBusy(null);
    }
  }

  /* Synced (phonebook) values are edited on the contact, not here — a sync would
     resurrect an in-place edit. No per-contact deep-link route exists, so take Ben
     to Contacts and name who to open. */
  function openContactFor(p: PriceListParticipant) {
    sprksNavigate({ kind: "screen", id: "contacts" });
    toast.show(`Open ${p.name} in Contacts to edit — that value syncs from your phonebook.`, "info");
  }

  const list = people ?? [];
  const count = list.length;
  /* Copy-aware: every ticked destination is one copy, so a person on 2 emails +
     1 number counts as 3 copies, not 1 person on "both". */
  const emailCopies = list.reduce((n, p) => n + p.emailDests.length, 0);
  const waCopies = list.reduce((n, p) => n + p.phoneDests.length, 0);
  const totalCopies = emailCopies + waCopies;
  const emailPeople = list.filter((p) => p.emailDests.length > 0).length;
  const waPeople = list.filter((p) => p.phoneDests.length > 0).length;
  /* How many also get the RapNet add-on — shown in the header strip when > 0. */
  const rapnetPeople = list.filter((p) => p.rapnetWeekly).length;
  /* An "issue" = won't be reached (no destination) OR the last send to them
     failed. The one slice Ben scans to answer "did Friday land for everyone?" */
  const isIssue = (p: PriceListParticipant) => !isReachable(p) || outcomes.get(p.uuid)?.tone === "red";
  const issues = list.filter(isIssue);
  const shownList =
    filter === "email"
      ? list.filter((p) => p.emailDests.length > 0)
      : filter === "whatsapp"
        ? list.filter((p) => p.phoneDests.length > 0)
        : filter === "issues"
          ? issues
          : filter === "rapnet"
            ? list.filter((p) => p.rapnetWeekly)
            : list;
  const qx = query.trim();
  const RESULT_CAP = 40;
  const shownResults = results ? results.slice(0, RESULT_CAP) : results;

  const chips: Array<{ key: typeof filter; label: string; n: number; danger?: boolean }> = [
    { key: "all", label: "All", n: count },
    { key: "email", label: "Email", n: emailPeople },
    { key: "whatsapp", label: "WhatsApp", n: waPeople },
    { key: "issues", label: "Issues", n: issues.length, danger: true },
    /* RapNet add-on slice — rendered only when at least one ON-LIST person gets it, so
       a residual RapNet preference on someone OFF the list is never counted or shown.
       Same squarish style as the rest (not a danger chip). */
    ...(rapnetPeople > 0 ? [{ key: "rapnet" as const, label: "RapNet", n: rapnetPeople }] : []),
  ];

  return (
    <div className="space-y-3">
      {/* Compact one-strip header */}
      <div className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white px-4 py-2.5">
        <div className="min-w-0">
          <div className="text-[12px] text-gray-800 tabular-nums">
            <span className="font-semibold text-gray-900">{count}</span> {count === 1 ? "person" : "people"}
            <span className="text-gray-300"> · </span>
            {totalCopies} {totalCopies === 1 ? "copy" : "copies"}
            <span className="text-gray-300"> · </span>
            {emailCopies} email
            <span className="text-gray-300"> · </span>
            {waCopies} WhatsApp
            {rapnetPeople > 0 ? (
              <>
                <span className="text-gray-300"> · </span>
                <span className="text-gray-500">{rapnetPeople} also RapNet</span>
              </>
            ) : null}
          </div>
          <div className="text-[10px] text-gray-400 mt-0.5 truncate">
            Email from redacted@example.invalid · WhatsApp from the SampleTradingCo line
          </div>
        </div>
        <span
          className="shrink-0 inline-flex items-center gap-1.5 text-[10px] text-gray-400 tabular-nums"
          title="Sends automatically every Friday at 05:30 UTC, with 07:00 and 09:00 UTC fallback slots if the list isn't out yet. The time shown is in your local timezone."
        >
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          {nextRun ? `Next: ${nextRun}` : "Sends every Friday"}
        </span>
      </div>

      {/* Add people */}
      <div className="rounded-lg border border-gray-200 bg-white p-3 space-y-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold text-gray-600">Add people</span>
          <span className="text-[10px] text-gray-400">— search your whole contact book</span>
        </div>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            /* Enter adds the top reachable match — the dropdown is already
               reachable-first, so that's the one under the cursor's thumb.
               Deliberately nothing else: no auto-scroll, no auto-opened editor. */
            if (e.key !== "Enter") return;
            e.preventDefault();
            const top = (shownResults ?? []).find((r) => r.reachable && !memberIds.has(r.uuid));
            if (!top || busy) return;
            void toggleMember(top);
          }}
          placeholder="Type a name, company, email or number…"
          className={inputCls}
        />
        {qx ? (
          results === null ? (
            <div className="text-[11px] text-gray-400 px-1 py-1.5">Searching…</div>
          ) : results.length === 0 ? (
            <div className="text-[11px] text-gray-400 px-1 py-1.5">No contacts match “{qx}”.</div>
          ) : (
            <div className="border border-gray-200 rounded-md overflow-hidden">
              <div className="divide-y divide-gray-100 max-h-72 overflow-y-auto">
                {(shownResults ?? []).map((r) => {
                  const on = memberIds.has(r.uuid);
                  return (
                    <button
                      key={r.uuid}
                      onClick={() => void toggleMember(r)}
                      disabled={busy === r.uuid}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-left hover:bg-gray-50 disabled:opacity-50 ${
                        r.reachable ? "" : "opacity-60"
                      }`}
                    >
                      <Avatar name={r.name} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[12px] text-gray-800 truncate">
                          {r.name}
                          {r.company ? <span className="text-gray-400"> · {r.company}</span> : null}
                        </span>
                        <span className={`block text-[10px] truncate ${r.reachable ? "text-gray-400" : "text-amber-500"}`}>
                          {r.reachable
                            ? r.email || r.whatsapp || r.emails[0] || r.phones[0]
                            : "no email or number yet — add one after"}
                        </span>
                      </span>
                      <span
                        className={`shrink-0 inline-flex items-center gap-1.5 text-[11px] ${
                          on ? "text-emerald-600 font-medium" : "text-gray-400"
                        }`}
                      >
                        <span
                          className={`grid h-4 w-4 place-items-center rounded text-[9px] text-white ${
                            on ? "bg-emerald-500" : "border border-gray-300 bg-white"
                          }`}
                        >
                          {on ? "✓" : ""}
                        </span>
                        {on ? "On list" : "Add"}
                      </span>
                    </button>
                  );
                })}
              </div>
              {results.length > RESULT_CAP ? (
                <div className="border-t border-gray-100 bg-gray-50/60 px-2.5 py-1.5 text-[10px] text-gray-400">
                  Showing first {RESULT_CAP} of {results.length} — keep typing to narrow it down.
                </div>
              ) : null}
            </div>
          )
        ) : null}
      </div>

      {/* The roster */}
      {people === null ? (
        <div className="text-[12px] text-gray-400 px-1 py-3">Loading…</div>
      ) : err ? (
        <div className="rounded-lg border border-red-200 bg-red-50/60 p-3 text-[11px] text-red-700">{err}</div>
      ) : list.length === 0 ? (
        <div className="rounded-lg border border-gray-200 bg-gray-50/60 p-4">
          <div className="text-[12px] font-medium text-gray-700">No one on the list yet</div>
          <div className="text-[11px] text-gray-500 mt-0.5">Search above to add your first recipient.</div>
        </div>
      ) : (
        <>
          {/* Filter chips */}
          <div className="flex items-center gap-1.5">
            {chips.map((c) => {
              const active = filter === c.key;
              const danger = c.danger && c.n > 0;
              return (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => setFilter(c.key)}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] transition-colors ${
                    active
                      ? danger
                        ? "border-red-500 bg-red-500 text-white"
                        : "border-gray-900 bg-gray-900 text-white"
                      : danger
                        ? "border-red-200 bg-red-50 text-red-600 hover:border-red-300"
                        : "border-gray-200 bg-white text-gray-600 hover:border-gray-400"
                  }`}
                >
                  {c.label}
                  <span className={`tabular-nums ${active ? "opacity-80" : "opacity-50"}`}>{c.n}</span>
                </button>
              );
            })}
          </div>

          {/* Ledger */}
          <div className="rounded-lg border border-gray-200 bg-white overflow-hidden">
            <div
              className={`${LEDGER_COLS} px-3 py-2 border-b border-gray-200 bg-gray-50/70 text-[10px] font-semibold uppercase tracking-wide text-gray-400`}
            >
              <span>Person</span>
              <span className="flex items-baseline justify-between gap-2 min-w-0">
                <span>Where it goes</span>
                {/* Sits one mark-column (60px) in from the right edge, so the
                    date labels the marks below without crowding them. */}
                <span
                  className="shrink-0 pr-[60px] normal-case tracking-normal font-medium text-gray-500 tabular-nums"
                  title="Weekday and date of the most recent send"
                >
                  {latestSendDate ? `Sent · ${fmtSentHeader(latestSendDate)}` : "Sent"}
                </span>
              </span>
              <span />
            </div>
            {shownList.length === 0 ? (
              <div className="px-3 py-6 text-center">
                <div className="text-[12px] font-medium text-gray-700">
                  {filter === "issues" ? "Nothing needs attention" : "No one matches this filter"}
                </div>
                <button
                  type="button"
                  onClick={() => setFilter("all")}
                  className="text-[11px] text-gray-500 hover:text-gray-700 underline-offset-2 hover:underline mt-0.5"
                >
                  Show all {count}
                </button>
              </div>
            ) : (
              <div className="divide-y divide-gray-100">
                {shownList.map((p) => (
                  <LedgerRow
                    key={p.uuid}
                    p={p}
                    busy={busy === p.uuid}
                    onToggle={toggleDest}
                    onRemove={remove}
                    onAdd={addDest}
                    onRename={renameDest}
                    onOpenContact={openContactFor}
                    onToggleRapnet={toggleRapnet}
                    destStatus={destOutcomes.get(p.uuid)}
                    hasSend={latestSendDate != null}
                  />
                ))}
              </div>
            )}
          </div>
        </>
      )}

      <WeekendLinesEditor
        weekendLines={weekendLines}
        draftLines={draftLines}
        dirty={linesDirty}
        saving={linesSaving}
        loadFailed={linesLoadFailed}
        onDraft={onDraftLines}
        onSave={onSaveLines}
        toast={toast}
      />
    </div>
  );
}

/* ─────────────────────── Weekend lines ─────────────────────── */

/* The rotating pool of Friday cover lines. One line goes out per week — the
   SAME line to everyone that week, the next line the week after (deliberately
   per-week, never per-person: the recipients talk to each other, and different
   "personal" greetings stamped at the same minute would read as a robot).
   Stored server-side so the Friday auto-send reads the same pool. The DRAFT
   lives in the parent (survives tab switches); this is a controlled editor. */
function WeekendLinesEditor({
  weekendLines,
  draftLines,
  dirty,
  saving,
  loadFailed,
  onDraft,
  onSave,
  toast,
}: {
  weekendLines: WeekendLinesPayload | null;
  draftLines: string[] | null;
  dirty: boolean;
  saving: boolean;
  loadFailed: boolean;
  onDraft: (lines: string[]) => void;
  onSave: () => Promise<WeekendLinesPayload>;
  toast: ReturnType<typeof useToast>;
}) {
  const rows = draftLines;

  function edit(i: number, v: string) {
    if (rows) onDraft(rows.map((l, j) => (j === i ? v : l)));
  }
  function remove(i: number) {
    if (rows) onDraft(rows.filter((_, j) => j !== i));
  }
  function add() {
    if (rows) onDraft([...rows, ""]);
  }
  async function save() {
    if (!rows || saving) return;
    try {
      const p = await onSave();
      toast.show(`Saved — this week's line: “${p.thisWeeksLine}”`, "success");
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Couldn't save the lines", "error");
    }
  }

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4 space-y-2">
      <div className="flex items-baseline gap-1.5 flex-wrap">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Weekend lines</div>
        <span className="text-[9px] font-normal normal-case tracking-normal text-gray-400">
          · one goes out each Friday — the same line for everyone that week, the next line the week after
        </span>
      </div>

      {rows === null ? (
        <div className="text-[11px] text-gray-400">
          {loadFailed
            ? "Couldn't load the lines — reload to try again."
            : "Loading…"}
        </div>
      ) : (
        <>
          <div className="space-y-1.5">
            {rows.map((l, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <span className="w-4 shrink-0 text-right text-[10px] tabular-nums text-gray-300">{i + 1}</span>
                <input value={l} onChange={(e) => edit(i, e.target.value)} className={inputCls} />
                <button
                  onClick={() => remove(i)}
                  title="Remove this line"
                  className="shrink-0 px-2 py-1 text-[11px] border border-gray-200 rounded-md text-gray-500 hover:bg-gray-50"
                >
                  ×
                </button>
              </div>
            ))}
            {rows.length === 0 && (
              <div className="text-[11px] text-gray-400">
                No lines — Fridays fall back to the built-in set until you add some.
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 pt-0.5">
            <button
              onClick={add}
              className="px-2 py-1 text-[11px] border border-gray-200 rounded-md text-gray-600 hover:bg-gray-50"
            >
              + Add line
            </button>
            <button
              onClick={() => void save()}
              disabled={!dirty || saving}
              className="px-2.5 py-1.5 text-[11px] font-medium text-white bg-gray-900 hover:bg-gray-800 rounded-md disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {saving ? "Saving…" : "Save lines"}
            </button>
          </div>

          {weekendLines && (
            <div className="text-[10px] text-gray-400 leading-relaxed">
              This week: &ldquo;{weekendLines.thisWeeksLine}&rdquo;
              <span className="mx-1.5 text-gray-300">·</span>
              next week: &ldquo;{weekendLines.nextWeeksLine}&rdquo;
              {dirty && <span className="ml-1.5 text-amber-500">— save to apply your edits</span>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ─────────────────────────── History ─────────────────────────── */

/* The honest delivery verdict for one archived send:
   • verified — the sweep confirmed every copy terminal; show N/N ✓ (green) or
     M/N · k failed (red). Durable, survives reload (from the ledger columns).
   • provisional — still in flight; show the live "n sent · m pending" from the
     latest sweep so the row moves as the paced blast lands.
   • status — no per-copy data yet (older send); fall back to the ledger status. */
function verdictOf(
  s: PriceListSendRow,
  count: SendVerifyCount | undefined,
): { kind: "verified" | "provisional" | "status"; sent: number; failed: number; pending: number; total: number } {
  if (s.verified_at) {
    const sent = s.verified_sent ?? 0;
    const failed = s.verified_failed ?? 0;
    return { kind: "verified", sent, failed, pending: 0, total: s.recipient_count || sent + failed };
  }
  if (count) {
    return { kind: "provisional", sent: count.sent, failed: count.failed, pending: count.pending, total: count.total || s.recipient_count };
  }
  return { kind: "status", sent: 0, failed: 0, pending: 0, total: s.recipient_count };
}

/* The change-detection stamp shown beside the label. Amber = prices moved, gray =
   identical to last week. Absent when unknown (no baseline / unconfident extract)
   — we never imply "No Change" without proof. */
function ChangeStamp({ change }: { change: string | null }) {
  if (change !== "changed" && change !== "unchanged") return null;
  const on = change === "changed";
  return (
    <span
      className={`ml-1.5 inline-flex items-center rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${
        on ? "bg-amber-100 text-amber-700" : "bg-gray-100 text-gray-500"
      }`}
      title={on ? "Prices changed since last week" : "Prices identical to last week"}
    >
      {on ? "Change!" : "No change"}
    </span>
  );
}

/* The verdict cell in the History row. Verified = the durable proof (green all-out
   / red on a shortfall); provisional = the live count while it's still sending;
   status = the ledger pill for a send with no per-copy data. */
function SendVerdict({
  verdict,
  status,
}: {
  verdict: { kind: "verified" | "provisional" | "status"; sent: number; failed: number; pending: number; total: number };
  status: string;
}) {
  if (verdict.kind === "verified") {
    const ok = verdict.failed === 0;
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${
          ok ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
        }`}
        title={ok ? "Every copy went out" : `${verdict.failed} of ${verdict.total} failed to send`}
      >
        {verdict.sent}/{verdict.total}
        {ok ? <span className="text-[10px]">✓</span> : <span> · {verdict.failed} failed</span>}
      </span>
    );
  }
  if (verdict.kind === "provisional") {
    return (
      <span
        className="inline-flex items-center gap-1 text-[11px] text-gray-500 tabular-nums"
        title="Still sending — paced one at a time"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-blue-400 animate-pulse" />
        {verdict.sent} sent · {verdict.pending} pending
        {verdict.failed > 0 ? <span className="text-red-600"> · {verdict.failed} failed</span> : null}
      </span>
    );
  }
  return <Pill t={sendStatusTone(status)}>{sendStatusLabel(status)}</Pill>;
}

function HistoryTab({ toast }: { toast: ReturnType<typeof useToast> }) {
  const [sends, setSends] = useState<PriceListSendRow[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [recips, setRecips] = useState<Record<string, SendRecipient[] | "loading" | "error">>({});
  /* Live per-send counts from the verification sweep (in-flight sends). */
  const [counts, setCounts] = useState<Record<string, SendVerifyCount>>({});

  async function load() {
    setLoadErr(null);
    try {
      const rows = await fetchPriceListSends();
      setSends(rows);
      /* Run the sweep: it finalizes the verdict for any send whose copies are all
         terminal (so the ✓ stamp appears) and hands back live counts for the rest.
         Then reload the ledger to pick up freshly-written verdicts. Best-effort —
         a sweep hiccup never blanks the archive. */
      try {
        const swept = await verifyPriceListSends();
        setCounts(Object.fromEntries(swept.map((c) => [c.sendId, c])));
        if (swept.some((c) => c.verified)) setSends(await fetchPriceListSends());
      } catch {
        /* archive still renders from the ledger status */
      }
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : "Couldn't load the archive");
      setSends([]);
    }
  }
  useEffect(() => {
    void load();
  }, []);

  /* Lightweight poll while any send is still in flight — the row's "n sent · m
     pending" moves live and finalizes to the ✓ stamp on its own. Stops once every
     send is verified. */
  const anyInFlight = (sends ?? []).some((s) => !s.verified_at);
  useEffect(() => {
    if (!anyInFlight) return;
    let live = true;
    const t = setInterval(async () => {
      try {
        const swept = await verifyPriceListSends();
        if (!live) return;
        setCounts(Object.fromEntries(swept.map((c) => [c.sendId, c])));
        if (swept.some((c) => c.verified)) setSends(await fetchPriceListSends());
      } catch {
        /* keep the last counts */
      }
    }, 25_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [anyInFlight]);

  async function toggle(id: string) {
    if (openId === id) {
      setOpenId(null);
      return;
    }
    setOpenId(id);
    /* Always re-fetch on open: a send is paced over minutes, so statuses move
       Pending → Delivered; and a just-fired send must not stay cached as empty
       or Pending. Re-opening always pulls the current truth. */
    setRecips((r) => ({ ...r, [id]: "loading" }));
    try {
      const list = await fetchSendRecipients(id);
      setRecips((r) => ({ ...r, [id]: list }));
    } catch {
      setRecips((r) => ({ ...r, [id]: "error" }));
    }
  }

  async function openPdf(path: string) {
    const url = await priceListDownloadUrl(path);
    if (!url) {
      toast.show("Couldn't open that file.", "error");
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  }

  if (sends === null) return <div className="text-[12px] text-gray-400 px-1 py-3">Loading…</div>;
  if (loadErr)
    return <div className="rounded-lg border border-red-200 bg-red-50/60 p-3 text-[11px] text-red-700">{loadErr}</div>;
  if (sends.length === 0)
    return (
      <div className="rounded-lg border border-gray-200 bg-gray-50/60 p-4">
        <div className="text-[12px] font-medium text-gray-700">No price lists sent yet</div>
        <div className="text-[11px] text-gray-500 mt-0.5">Send this week&apos;s list from the Send tab.</div>
      </div>
    );

  return (
    <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
      {sends.map((s) => {
        const open = openId === s.id;
        const list = recips[s.id];
        /* RapNet add-on copies that rode with this send (from the ledger's data jsonb). */
        const rnCount = s.data?.rapnet?.count ?? 0;
        /* People beats copies when we know it: "3 also got RapNet" is a headcount Ben can
           act on, where the copy count silently double-counts anyone on both channels.
           Older sends (and crash-retry resumes) have no people figure — those stay on the
           honest copies wording rather than passing a copy count off as people. */
        const rnPeople = s.data?.rapnet?.people;
        return (
          <div key={s.id} className="border-b border-gray-50 last:border-b-0">
            <div className="group flex items-center px-3 py-2.5 hover:bg-gray-50/50">
              <button onClick={() => void toggle(s.id)} className="flex items-center flex-1 min-w-0 text-left">
                <span className={`text-gray-400 mr-1.5 transition-transform ${open ? "rotate-90" : ""}`}>›</span>
                <span className="w-24 text-[11px] text-gray-500 tabular-nums shrink-0">{fmtDate(s.created_at)}</span>
                <span className="flex-1 ml-2 min-w-0">
                  <span className="block text-[12px] text-gray-800 truncate">
                    {s.label}
                    <ChangeStamp change={s.price_change} />
                    {rnCount > 0 ? (
                      <span
                        className="ml-1.5 text-[10px] font-medium text-gray-500"
                        /* SCOPE, never outcome. These are written when the copies are
                           QUEUED, and a queued copy can still fail or go dead, so "got" /
                           "delivered" would claim a delivery this number cannot prove —
                           and would contradict the send status shown on this same row,
                           which is the one place that reports what actually landed. */
                        title={`RapNet add-on — ${rnCount} ${
                          rnCount === 1 ? "copy" : "copies"
                        } included${
                          rnPeople != null ? ` for ${rnPeople} ${rnPeople === 1 ? "person" : "people"}` : ""
                        }. Whether they landed is the send status on this row.`}
                      >
                        {rnPeople != null
                          ? `· ${rnPeople} also on RapNet`
                          : `· ${rnCount} RapNet ${rnCount === 1 ? "copy" : "copies"}`}
                      </span>
                    ) : null}
                  </span>
                  <span className="block text-[10px] text-gray-400 truncate">
                    {s.filename} · {s.email_count}✉ · {s.whatsapp_count}✆
                    {s.skipped_count > 0 ? ` · ${s.skipped_count} skipped` : ""}
                  </span>
                </span>
              </button>
              <span className="w-44 text-right shrink-0 ml-2">
                <SendVerdict verdict={verdictOf(s, counts[s.id])} status={s.status} />
              </span>
              <span className="w-[70px] flex items-center justify-end shrink-0 ml-2">
                <button
                  onClick={() => void openPdf(s.storage_path)}
                  className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
                >
                  Open PDF
                </button>
              </span>
            </div>

            {open && (
              <div className="px-3 pb-3 pt-0.5 bg-gray-50/40">
                {list === "loading" || list === undefined ? (
                  <div className="text-[11px] text-gray-400 px-1 py-2">Loading who it went to…</div>
                ) : list === "error" ? (
                  <div className="text-[11px] text-red-600 px-1 py-2">Couldn&apos;t load the recipient list.</div>
                ) : list.length === 0 ? (
                  <div className="text-[11px] text-gray-400 px-1 py-2">No per-person records for this send.</div>
                ) : (
                  <div className="border border-gray-200 rounded-md bg-white divide-y divide-gray-100">
                    {list.map((r, i) => (
                      <div key={`${r.handle}-${i}`} className="flex items-center px-2.5 py-1.5 text-[11px]">
                        <span className="flex-1 min-w-0">
                          <span className="block text-gray-800 truncate">{r.name}</span>
                          <span className="block text-[10px] text-gray-400 truncate">
                            {r.channel === "whatsapp" ? "WhatsApp" : "Email"} · {r.handle}
                          </span>
                          {/* Outright failure → show the worker's reason. Not a soft
                              bounce / delivery receipt (SPRKS holds no such signal). */}
                          {(r.status === "failed" || r.status === "dead") && r.lastError ? (
                            <span className="block text-[10px] text-red-600 truncate" title={r.lastError}>
                              {r.lastError}
                            </span>
                          ) : null}
                        </span>
                        <span className="text-[10px] text-gray-400 tabular-nums w-12 text-right mr-2">{fmtTime(r.sentAt)}</span>
                        <span className="shrink-0">
                          <Pill t={rcptTone(r.status)}>{rcptLabel(r.status)}</Pill>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
