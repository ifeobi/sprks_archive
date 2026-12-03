"use client";

/* WhatsAppZipImporter — batch drag-drop importer for WhatsApp chat exports.
 *
 * Two-step flow inside one modal:
 *   1. REVIEW — drop many .zip at once. Each filename is parsed instantly (no
 *      unzip, safe for multi-GB exports) into a contact name + the line the chat
 *      ran on, matched against existing contacts, and shown as an editable
 *      routing row: which entity + which conversation it will land in. A chat
 *      that looks personal is flagged so importing it is a deliberate choice.
 *   2. IMPORT — each file uploads with a VISIBLE per-file progress bar, then the
 *      worker's parse/write progress streams in per row. Failures show ON the
 *      row — never a toast that hides behind the modal (the old dead-end bug).
 *
 * Opened per-line from Settings → Channels → Import history (defaultEntity set).
 * defaultContactId pre-routes every file to one contact (per-contact path). */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  uploadZipImport,
  useZipImportStatus,
  useRecentZipImports,
  previewZipImportReverse,
  reverseZipImport,
  parseWhatsAppExportName,
  type ParsedExportName,
  type ZipImportRow,
  type ReversePreview,
} from "@/lib/supabase/zipImportRepo";
import { fetchContacts, type LegacyContact } from "@/lib/supabase/contactsRepo";
import { supabase } from "@/lib/supabase/client";
import { formatNumber, readLocaleFromStorage } from "@/lib/format";
import { ENTITY_META, ENTITY_ORDER, type AllEntityId } from "@/ui/tokens";

/** Tags an import can actually be STORED under. Bounded by the DB's
    entity CHECKs on zip_imports + conversations (0139) — the storefront
    brands RG/AD/VH are inbox-visible but have no storage grant yet, so
    offering them here would turn the silent OJ fallback into a hard
    insert failure. Widening needs the AU-style migration + an RLS-grant
    decision, not a picker edit. */
type EntityTag = "br" | "oj" | "gd" | "aa" | "aj" | "hd" | "au";
const IMPORT_TAGS = ["br", "oj", "gd", "aa", "aj", "hd", "au"] as const satisfies readonly EntityTag[];
const IMPORT_TAG_SET = new Set<string>(IMPORT_TAGS);

/* Membership pinned above; ORDER + LABELS come from the one canonical
   entity table so this picker can't drift from the app's naming again. */
const ENTITY_OPTIONS: { id: EntityTag; label: string }[] = ENTITY_ORDER
  .filter((id): id is EntityTag => IMPORT_TAG_SET.has(id))
  .map((id) => ({ id, label: ENTITY_META[id].label }));
const ENTITY_LABEL = new Map(ENTITY_OPTIONS.map((e) => [e.id, e.label]));
const VALID_ENTITIES = new Set<EntityTag>(ENTITY_OPTIONS.map((e) => e.id));

/** A connected WhatsApp line, passed in GENERAL-import mode so each dropped
 *  export can be auto-routed to the line whose number it ran on. */
export interface ImportLine {
  /** integration_connections.id — the live Baileys line identity. */
  id: string;
  /** The line's own phone number in e164 (worker-stamped waNumber). */
  digits: string;
  /** The line's legal entity (br|oj|gd|…). */
  entity: string;
  /** OJ brand override on the line (AA/AJ/HD), if any. */
  brand?: string | null;
  /** Human label for the line ("BR · redacted@example.invalid", "Antwerp Ateliers"). */
  label: string;
}

interface Props {
  /** Pre-route every dropped file to this contact (per-contact path). */
  defaultContactId?: string | null;
  /** Default entity — the line the importer was opened on. */
  defaultEntity?: EntityTag | string;
  /** GENERAL import: the connected lines to auto-match each export against by
   *  the number it ran on. Presence of this = line-agnostic "drop everything"
   *  mode (opened from the general Import button, not one line's row). */
  lines?: ImportLine[];
  /** Per-line importer: the exact connected line it was opened from. */
  defaultLine?: ImportLine | null;
  onClose?: () => void;
}

/** Last 9 digits — tolerant phone match (country-code / formatting agnostic),
 *  same shape as the DB's norm_phone_9. */
function last9(s: string): string {
  return (s || "").replace(/\D/g, "").slice(-9);
}

/** The import tag a line books under — brand (AA/AJ/HD) folds to its tag, a
 *  storefront entity folds to its booking entity, else the entity itself. */
function lineTag(line: ImportLine): EntityTag {
  const raw = (line.brand ? line.brand : line.entity).toLowerCase();
  if (IMPORT_TAG_SET.has(raw)) return raw as EntityTag;
  const acct = ENTITY_META[line.entity as AllEntityId]?.acctEntity;
  return acct && IMPORT_TAG_SET.has(acct) ? (acct as EntityTag) : "oj";
}

/** Find the connected line an export ran on, by its parsed "→ +NNN" number. */
function matchLine(sourceLine: string | null, lines: ImportLine[] | undefined): ImportLine | null {
  if (!sourceLine || !lines || lines.length === 0) return null;
  const z = last9(sourceLine);
  if (z.length < 8) return null;
  return lines.find((l) => last9(l.digits) === z) ?? null;
}

interface QueuedImport {
  id: string;
  file: File;
  parsed: ParsedExportName;
  entity: EntityTag;
  /** Resolved contact UUID, or null when a new contact will be created. */
  contactId: string | null;
  contactName: string;
  /** Counterparty digits used by live Baileys thread resolution. */
  peerHandle: string;
  /** Our exact connected line; together with peerHandle this makes continuity. */
  credentialId: string | null;
  /** Exact sender label used for the operator inside _chat.txt. */
  selfName: string;
  /** IANA zone in which the export's wall-clock timestamps were written. */
  importTimezone: string;
  /** GENERAL mode: the connected line this export's number matched ("BR · info@…"),
   *  or null when unrecognised. PROVENANCE — set once, never cleared, so a later
   *  manual entity change still shows which number it came from (not a false
   *  "unrecognised" warning). Routing itself is by entity/brand, not by line. */
  matchedLineLabel: string | null;
  /** GENERAL mode: true when this export matched no line AND the operator hasn't
   *  picked a destination yet — blocks import until they choose, so an
   *  unrecognised chat never silently lands in the first line's entity. */
  needsRoute: boolean;
  /** True once the operator hand-picked the contact — stops auto-rematch. */
  edited: boolean;
  /** Non-null when the file can't be imported (e.g. not a .zip). */
  invalidReason: string | null;
  skip: boolean;
}

type JobPhase = "waiting" | "uploading" | "queued" | "failed";
interface ImportJob {
  queueId: string;
  file: File;
  displayName: string;
  entity: EntityTag;
  sourceLine: string | null;
  contactName: string;
  uploadPct: number;
  phase: JobPhase;
  rowId: string | null;
  error: string | null;
}

const nameOf = (c: LegacyContact): string => String(c?.name ?? "").trim();
const uuidOf = (c: LegacyContact): string => String(c?.uuid ?? c?.id ?? "");
const entsOf = (c: LegacyContact): string[] => (Array.isArray(c?.ents) ? c.ents : []);
const peerOf = (c: LegacyContact | undefined): string =>
  String(c?.whatsapp ?? c?.phone ?? "").replace(/\D/g, "");

/** Best contact for a parsed export name: exact (case-insensitive, entity-
 *  preferred) then a guarded contains match; null = will create a new contact. */
function bestContactMatch(
  coreName: string,
  entity: EntityTag,
  contacts: LegacyContact[],
): { contactId: string | null; contactName: string } {
  const lc = coreName.trim().toLowerCase();
  if (!lc || contacts.length === 0) return { contactId: null, contactName: coreName };

  const exact = contacts.filter((c) => nameOf(c).toLowerCase() === lc);
  const pickExact = exact.find((c) => entsOf(c).includes(entity)) ?? exact[0];
  if (pickExact) return { contactId: uuidOf(pickExact), contactName: nameOf(pickExact) };

  /* Whole-word coverage only — substring containment glued "Anna" onto
     "Hannah"/"Joanna". EVERY parsed word (≥3 chars) must appear as a whole
     word in the contact name: a bare "Anna" still finds "Anna Kowalski",
     but "David Cohen" can no longer ride a shared first name onto
     "David Weiss" — different-surname exports create a new contact. */
  const lcWords = lc.split(/\s+/).filter((w) => w.length >= 3);
  const wordHit = contacts
    .filter((c) => {
      const words = nameOf(c).toLowerCase().split(/\s+/);
      return lcWords.length > 0 && lcWords.every((w) => words.includes(w));
    })
    .sort((a, b) => nameOf(a).length - nameOf(b).length);
  const pick = wordHit.find((c) => entsOf(c).includes(entity)) ?? wordHit[0];
  if (pick) return { contactId: uuidOf(pick), contactName: nameOf(pick) };

  return { contactId: null, contactName: coreName };
}

function initials(name: string): string {
  const parts = name.replace(/[^\p{L}\p{N}\s]/gu, "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function prettyLine(line: string | null): string {
  if (!line) return "";
  // +32477889019 → +32 477 88 90 19  (loose, purely cosmetic)
  const m = line.match(/^\+(\d{2})(\d{3})(\d{2})(\d{2})(\d{2})$/);
  if (m) return `+${m[1]} ${m[2]} ${m[3]} ${m[4]} ${m[5]}`;
  return line;
}

function fmtBytes(n: number): string {
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (n >= 1024 * 1024) return `${Math.round(n / (1024 * 1024))} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

export function WhatsAppZipImporter({
  defaultContactId,
  defaultEntity = "oj",
  lines,
  defaultLine = null,
  onClose,
}: Props) {
  /** Line-agnostic "drop everything" mode — each export self-routes by its
   *  number instead of defaulting to one opened line. */
  const generalMode = !!lines && lines.length > 0;
  /* A storefront-brand line (RG/AD/VH…) can open the importer, but imports
     store under a bookable tag — fold to the brand's BOOKING entity instead
     of a blanket OJ guess (same result for today's OJ brands, right result
     for any future brand booking elsewhere). */
  const initialEntity: EntityTag = IMPORT_TAG_SET.has(String(defaultEntity))
    ? (defaultEntity as EntityTag)
    : (() => {
        const acct = ENTITY_META[defaultEntity as AllEntityId]?.acctEntity;
        return acct && IMPORT_TAG_SET.has(acct) ? (acct as EntityTag) : "oj";
      })();

  const [view, setView] = useState<"import" | "history">("import");
  const [stage, setStage] = useState<"review" | "importing">("review");
  const [queue, setQueue] = useState<QueuedImport[]>([]);
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  /** rowId → latest live import row, reported up by each ImportJobRow so the
   *  parent can show ONE overall progress + time-left headline for the batch. */
  const [liveRows, setLiveRows] = useState<Record<string, ZipImportRow>>({});
  const reportRow = useCallback((rowId: string, row: ZipImportRow) => {
    setLiveRows((prev) => (prev[rowId] === row ? prev : { ...prev, [rowId]: row }));
  }, []);
  const [contacts, setContacts] = useState<LegacyContact[]>([]);
  const [contactsReady, setContactsReady] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [pickerOpenId, setPickerOpenId] = useState<string | null>(null);
  /** contactUuid → has ≥1 existing conversation. Undefined = not yet checked. */
  const [convByContact, setConvByContact] = useState<Record<string, boolean>>({});
  const uidRef = useRef(0);

  // Load the contact list once (cached app-wide) for matching + the picker.
  useEffect(() => {
    let alive = true;
    fetchContacts()
      .then((rows) => {
        if (!alive) return;
        setContacts(rows);
        setContactsReady(true);
      })
      .catch(() => {
        if (alive) setContactsReady(true); // proceed — everything becomes "new contact"
      });
    return () => {
      alive = false;
    };
  }, []);

  const defaultContact = useMemo(
    () => (defaultContactId ? contacts.find((c) => uuidOf(c) === defaultContactId) : undefined),
    [contacts, defaultContactId],
  );

  // Re-match auto (un-edited) rows once the contact list arrives.
  useEffect(() => {
    if (!contactsReady) return;
    setQueue((prev) =>
      prev.map((q) => {
        if (q.edited || q.invalidReason) return q;
        if (defaultContactId) {
          return {
            ...q,
            contactId: defaultContactId,
            contactName: defaultContact ? nameOf(defaultContact) : q.parsed.coreName,
            peerHandle: peerOf(defaultContact),
          };
        }
        const m = bestContactMatch(q.parsed.coreName, q.entity, contacts);
        const matchedContact = m.contactId
          ? contacts.find((c) => uuidOf(c) === m.contactId)
          : undefined;
        return {
          ...q,
          contactId: m.contactId,
          contactName: m.contactName,
          peerHandle: peerOf(matchedContact),
        };
      }),
    );
  }, [contactsReady, contacts, defaultContactId, defaultContact]);

  // Look up which matched contacts already have a conversation (for the "merges
  // into existing" vs "starts a conversation" copy). One query per new id set.
  useEffect(() => {
    const ids = Array.from(
      new Set(queue.map((q) => q.contactId).filter((id): id is string => !!id && !(id in convByContact))),
    );
    if (ids.length === 0) return;
    let alive = true;
    void supabase()
      .from("conversations")
      .select("contact_id")
      .in("contact_id", ids)
      .then(({ data }: { data: { contact_id: string }[] | null }) => {
        if (!alive) return;
        const withConvo = new Set((data ?? []).map((r) => r.contact_id));
        setConvByContact((prev) => {
          const next = { ...prev };
          for (const id of ids) next[id] = withConvo.has(id);
          return next;
        });
      });
    return () => {
      alive = false;
    };
  }, [queue, convByContact]);

  function addFiles(files: FileList | File[]) {
    const additions: QueuedImport[] = Array.from(files).map((file) => {
      const parsed = parseWhatsAppExportName(file.name);
      const isZip = file.name.toLowerCase().endsWith(".zip");
      // GENERAL mode: self-route by the number the chat ran on. Falls back to
      // the default entity when the file's number isn't one of the lines.
      const hitLine = matchLine(parsed.sourceLine, lines);
      const routedLine = hitLine ?? defaultLine;
      const rowEntity: EntityTag = hitLine ? lineTag(hitLine) : initialEntity;
      const base: QueuedImport = {
        id: `q${uidRef.current++}`,
        file,
        parsed,
        entity: rowEntity,
        contactId: null,
        contactName: parsed.coreName,
        peerHandle: "",
        credentialId: routedLine?.id ?? null,
        selfName: "",
        importTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Brussels",
        matchedLineLabel: hitLine ? hitLine.label : null,
        // Unmatched general-mode drops must be routed by hand before import —
        // never bulk-imported into the arbitrary first-line fallback entity.
        needsRoute: generalMode && isZip && !hitLine,
        edited: false,
        invalidReason: isZip ? null : "Not a .zip file",
        skip: false,
      };
      if (!isZip) return base;
      if (defaultContactId) {
        return {
          ...base,
          contactId: defaultContactId,
          contactName: defaultContact ? nameOf(defaultContact) : parsed.coreName,
          peerHandle: peerOf(defaultContact),
        };
      }
      const m = contactsReady
        ? bestContactMatch(parsed.coreName, rowEntity, contacts)
        : { contactId: null, contactName: parsed.coreName };
      const matchedContact = m.contactId
        ? contacts.find((c) => uuidOf(c) === m.contactId)
        : undefined;
      return {
        ...base,
        contactId: m.contactId,
        contactName: m.contactName,
        peerHandle: peerOf(matchedContact),
      };
    });
    // De-dupe by filename+size — against what's already queued AND within this
    // same drop (two identical files in one multi-select otherwise both queue).
    setQueue((prev) => {
      const seen = new Set(prev.map((q) => `${q.file.name}:${q.file.size}`));
      const fresh = additions.filter((a) => {
        const key = `${a.file.name}:${a.file.size}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      return [...prev, ...fresh];
    });
  }

  function patchRow(id: string, patch: Partial<QueuedImport>) {
    setQueue((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  }
  function removeRow(id: string) {
    setQueue((prev) => prev.filter((q) => q.id !== id));
    if (pickerOpenId === id) setPickerOpenId(null);
  }

  function changeEntity(id: string, entity: EntityTag) {
    setQueue((prev) =>
      prev.map((q) => {
        if (q.id !== id) return q;
        // A manual entity pick resolves the route (clears needsRoute) but keeps
        // matchedLineLabel — that's provenance (which number it came from), not a
        // routing claim, so it must not flip the row to a false "unrecognised".
        // The LINE, however, is an identity claim: keep it only while it still
        // belongs to the picked entity — never silently swap to the entity's
        // first line (the row would then import under a line the file never
        // ran on while the provenance label says otherwise). Cleared = the
        // operator picks the line explicitly before Import arms.
        const allLines = lines ?? (defaultLine ? [defaultLine] : []);
        const currentLine = allLines.find((line) => line.id === q.credentialId);
        const keptCredentialId =
          currentLine && lineTag(currentLine) === entity ? currentLine.id : null;
        if (q.edited || defaultContactId) {
          return { ...q, entity, credentialId: keptCredentialId, needsRoute: false };
        }
        const m = bestContactMatch(q.parsed.coreName, entity, contacts);
        const matchedContact = m.contactId
          ? contacts.find((c) => uuidOf(c) === m.contactId)
          : undefined;
        return {
          ...q,
          entity,
          contactId: m.contactId,
          contactName: m.contactName,
          peerHandle: peerOf(matchedContact),
          credentialId: keptCredentialId,
          needsRoute: false,
        };
      }),
    );
  }

  const importable = queue.filter(
    (q) =>
      !q.skip &&
      !q.invalidReason &&
      !q.needsRoute &&
      !!q.credentialId &&
      q.peerHandle.length >= 6 &&
      q.peerHandle.length <= 15 &&
      q.selfName.trim().length > 0 &&
      isValidIanaTimezone(q.importTimezone),
  );
  const needRouteCount = queue.filter((q) => q.needsRoute && !q.skip && !q.invalidReason).length;

  async function startImport() {
    if (importable.length === 0) return;
    const initial: ImportJob[] = importable.map((q) => ({
      queueId: q.id,
      file: q.file,
      displayName: q.parsed.displayName,
      entity: q.entity,
      sourceLine: q.parsed.sourceLine,
      contactName: q.contactName,
      uploadPct: 0,
      phase: "waiting",
      rowId: null,
      error: null,
    }));
    setJobs(initial);
    setStage("importing");

    // Sequential — a multi-GB upload shouldn't fight the others for bandwidth.
    for (const q of importable) {
      setJobs((prev) => prev.map((j) => (j.queueId === q.id ? { ...j, phase: "uploading" } : j)));
      const result = await uploadZipImport(
        {
          file: q.file,
          contactId: q.contactId,
          contactHint: q.parsed.coreName,
          entity: q.entity,
          credentialId: q.credentialId!,
          peerHandle: q.peerHandle,
          sourceLine: q.parsed.sourceLine,
          selfName: q.selfName,
          importTimezone: q.importTimezone,
        },
        (pct) => setJobs((prev) => prev.map((j) => (j.queueId === q.id ? { ...j, uploadPct: pct } : j))),
      );
      setJobs((prev) =>
        prev.map((j) => {
          if (j.queueId !== q.id) return j;
          if ("error" in result) return { ...j, phase: "failed", error: result.error };
          return { ...j, phase: "queued", rowId: result.row.id, uploadPct: 100 };
        }),
      );
    }
  }

  const allSettledJob = jobs.length > 0 && jobs.every((j) => j.phase === "failed" || j.phase === "queued");

  function backToReview() {
    setJobs([]);
    setQueue([]);
    // Drop the cached conversation-existence lookups too — after an import the
    // worker may have CREATED a conversation for a contact we'd cached as
    // "no conversation", so a fresh drop must re-check rather than show stale
    // "starts a conversation" copy.
    setConvByContact({});
    setLiveRows({});
    setStage("review");
  }

  return (
    <div className="p-4 space-y-3">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-[14px] font-semibold text-gray-900">
            {generalMode ? "Import chats" : "Import WhatsApp history"}
          </div>
          <div className="text-[11px] text-gray-500 leading-relaxed max-w-md mt-1">
            {view === "history"
              ? "Every import you've run — newest first. Reverse one to pull exactly what it added back out."
              : stage === "review"
                ? generalMode
                  ? "Drop all your chat exports at once — SPRKS reads each one's number and shows which line it lands on. Check the list, then import."
                  : "On your phone: WhatsApp → open a chat → ⋮ → More → Export chat. Drop the .zip files here — SPRKS shows where each one lands before anything is imported."
                : "Uploading and importing. You can close this — it keeps running."}
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 text-[16px] leading-none"
            aria-label="Close"
          >
            ×
          </button>
        )}
      </div>

      {/* Import | History — the manager's two faces. */}
      <div className="flex items-center gap-1 border-b border-gray-200 -mx-4 px-4">
        {(["import", "history"] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            className={
              "text-[12px] font-medium px-2.5 py-1.5 -mb-px border-b-2 transition-colors " +
              (view === v
                ? "border-emerald-500 text-gray-900"
                : "border-transparent text-gray-500 hover:text-gray-800")
            }
          >
            {v === "import" ? "Import" : "History"}
          </button>
        ))}
      </div>

      {view === "history" ? (
        <ImportHistory />
      ) : stage === "review" ? (
        <>
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (e.dataTransfer.files.length > 0) addFiles(e.dataTransfer.files);
            }}
            className={
              "block border-2 border-dashed rounded-lg p-5 text-center cursor-pointer transition-colors " +
              (dragOver ? "border-emerald-400 bg-emerald-50" : "border-gray-300 hover:border-gray-400")
            }
          >
            <input
              type="file"
              accept=".zip,application/zip"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) addFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <div className="text-[12px] text-gray-700">
              {queue.length > 0 ? "Drop more .zip files, or click to add" : "Drop .zip files here, or click to pick"}
            </div>
            <div className="text-[10px] text-gray-400 mt-1">
              Multiple files OK · any size, upload resumes on network drops
            </div>
          </label>

          {queue.length > 0 && (
            <div className="space-y-1.5">
              {queue.map((q) => (
                <ReviewRow
                  key={q.id}
                  row={q}
                  generalMode={generalMode}
                  hasConversation={q.contactId ? convByContact[q.contactId] : undefined}
                  contacts={contacts}
                  availableLines={lines ?? (defaultLine ? [defaultLine] : [])}
                  contactsReady={contactsReady}
                  pickerOpen={pickerOpenId === q.id}
                  onTogglePicker={() => setPickerOpenId(pickerOpenId === q.id ? null : q.id)}
                  onChangeEntity={(e) => changeEntity(q.id, e)}
                  onChangeLine={(credentialId) => {
                    const line = (lines ?? (defaultLine ? [defaultLine] : [])).find(
                      (candidate) => candidate.id === credentialId,
                    );
                    if (!line) return;
                    patchRow(q.id, {
                      credentialId: line.id,
                      entity: lineTag(line),
                      matchedLineLabel: line.label,
                      needsRoute: false,
                    });
                  }}
                  onPickContact={(contactId, contactName, peerHandle) => {
                    patchRow(q.id, { contactId, contactName, peerHandle, edited: true });
                    setPickerOpenId(null);
                  }}
                  onCreateNew={() => {
                    patchRow(q.id, { contactId: null, contactName: q.parsed.coreName, edited: true });
                    setPickerOpenId(null);
                  }}
                  onRemove={() => removeRow(q.id)}
                  onPeerHandleChange={(peerHandle) =>
                    patchRow(q.id, { peerHandle: peerHandle.replace(/\D/g, "") })
                  }
                  onSelfNameChange={(selfName) => patchRow(q.id, { selfName })}
                  onTimezoneChange={(importTimezone) => patchRow(q.id, { importTimezone })}
                />
              ))}
            </div>
          )}

          {queue.length > 0 && (
            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-gray-500">
                {importable.length > 0
                  ? `${importable.length} chat${importable.length === 1 ? "" : "s"} ready`
                  : "Nothing to import yet"}
                {needRouteCount > 0 && ` · ${needRouteCount} need a line`}
                {queue.length - importable.length - needRouteCount > 0 &&
                  ` · ${queue.length - importable.length - needRouteCount} skipped`}
              </span>
              <button
                type="button"
                disabled={importable.length === 0}
                onClick={startImport}
                className={
                  "px-3 py-1.5 text-[12px] font-medium rounded " +
                  (importable.length === 0
                    ? "bg-gray-100 text-gray-400 cursor-not-allowed"
                    : "bg-emerald-600 text-white hover:bg-emerald-700")
                }
              >
                Import {importable.length} chat{importable.length === 1 ? "" : "s"}
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <OverallProgress jobs={jobs} liveRows={liveRows} />
          <div className="space-y-1.5">
            {jobs.map((job) => (
              <ImportJobRow key={job.queueId} job={job} onRow={reportRow} />
            ))}
          </div>
          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] text-gray-500">
              {allSettledJob ? "All uploaded — importing continues in the background." : "Uploading…"}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={backToReview}
                className="px-2.5 py-1 text-[11px] font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50"
              >
                Import more
              </button>
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="px-2.5 py-1 text-[11px] font-medium text-white bg-gray-900 rounded hover:bg-gray-800"
                >
                  Close
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function ReviewRow({
  row,
  generalMode,
  hasConversation,
  contacts,
  availableLines,
  contactsReady,
  pickerOpen,
  onTogglePicker,
  onChangeEntity,
  onChangeLine,
  onPickContact,
  onCreateNew,
  onRemove,
  onPeerHandleChange,
  onSelfNameChange,
  onTimezoneChange,
}: {
  row: QueuedImport;
  generalMode: boolean;
  hasConversation: boolean | undefined;
  contacts: LegacyContact[];
  availableLines: ImportLine[];
  contactsReady: boolean;
  pickerOpen: boolean;
  onTogglePicker: () => void;
  onChangeEntity: (e: EntityTag) => void;
  onChangeLine: (credentialId: string) => void;
  onPickContact: (contactId: string, contactName: string, peerHandle: string) => void;
  onCreateNew: () => void;
  onRemove: () => void;
  onPeerHandleChange: (peerHandle: string) => void;
  onSelfNameChange: (selfName: string) => void;
  onTimezoneChange: (timeZone: string) => void;
}) {
  const invalid = !!row.invalidReason;
  const rowBg = invalid
    ? "bg-red-50 border-red-100"
    : row.parsed.isPrivate
      ? "bg-amber-50 border-amber-100"
      : "bg-white border-gray-200";

  let targetText: string;
  let targetTone = "text-gray-500";
  if (invalid) {
    targetText = row.invalidReason!;
    targetTone = "text-red-600";
  } else if (!contactsReady) {
    targetText = "reading your contacts…";
  } else if (row.contactId === null) {
    targetText = "creates a new contact + conversation";
  } else if (hasConversation === undefined) {
    targetText = "…";
  } else if (hasConversation) {
    targetText = "merges into existing conversation";
  } else {
    targetText = "starts a conversation";
  }

  return (
    <div className={"border rounded-lg " + rowBg}>
      <div className="flex items-start gap-2.5 p-2.5">
        <div
          className={
            "w-7 h-7 rounded-full shrink-0 flex items-center justify-center text-[10px] font-semibold " +
            (invalid ? "bg-red-100 text-red-700" : "bg-emerald-50 text-emerald-700")
          }
        >
          {initials(row.contactName || row.parsed.coreName)}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[12px] font-medium text-gray-900 truncate">{row.parsed.displayName}</span>
            {row.parsed.isPrivate && !invalid && (
              <span className="text-[9px] text-amber-700 border border-amber-300 rounded px-1 leading-[14px]">private</span>
            )}
          </div>
          <div className="text-[10px] mt-0.5 truncate">
            {row.matchedLineLabel ? (
              // Recognised the number → routes to that line's entity/brand. State
              // the ENTITY it books to (the real target), not the line, so the
              // label can't overpromise line-level routing that doesn't persist.
              <span className="text-emerald-700 font-medium">
                from {row.matchedLineLabel} → {ENTITY_LABEL.get(row.entity) ?? row.entity.toUpperCase()}
                <span className="text-gray-400 font-normal"> · {fmtBytes(row.file.size)}</span>
              </span>
            ) : generalMode && row.needsRoute && !invalid ? (
              <span className="text-amber-700">
                {row.parsed.sourceLine
                  ? `ran on ${prettyLine(row.parsed.sourceLine)} — not one of your lines, pick where it goes below`
                  : "no number in this file — pick where it goes below"}
                <span className="text-gray-400"> · {fmtBytes(row.file.size)}</span>
              </span>
            ) : generalMode && !invalid ? (
              <span className="text-gray-500">
                books to {ENTITY_LABEL.get(row.entity) ?? row.entity.toUpperCase()}
                <span className="text-gray-400"> · {fmtBytes(row.file.size)}</span>
              </span>
            ) : (
              <span className="text-gray-400">
                {row.parsed.sourceLine ? `from your line ${prettyLine(row.parsed.sourceLine)} · ` : ""}
                {fmtBytes(row.file.size)}
              </span>
            )}
          </div>

          {!invalid && (
            <div className="mt-1.5 space-y-1.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-gray-300 text-[12px]">→</span>
                {availableLines.length > 0 && (
                  <select
                    value={row.credentialId ?? ""}
                    onChange={(e) => onChangeLine(e.target.value)}
                    className="max-w-[170px] text-[10px] border border-gray-200 rounded px-1 py-0.5 bg-white text-gray-700"
                    aria-label="Connected WhatsApp line"
                  >
                    <option value="">Choose line…</option>
                    {availableLines.map((line) => (
                      <option key={line.id} value={line.id}>
                        {line.label}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  value={row.entity}
                  onChange={(e) => onChangeEntity(e.target.value as EntityTag)}
                  className="text-[10px] border border-gray-200 rounded px-1 py-0.5 bg-white text-gray-700"
                  aria-label="Entity"
                >
                  {ENTITY_OPTIONS.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={onTogglePicker}
                  className="text-[11px] text-gray-800 border border-gray-200 rounded px-1.5 py-0.5 bg-white hover:bg-gray-50 max-w-[150px] truncate"
                  title="Change contact"
                >
                  {row.contactId === null ? `new: ${row.contactName}` : row.contactName} ▾
                </button>
                <span className={"text-[10px] " + targetTone}>{targetText}</span>
              </div>
              <label className="flex items-center gap-1.5 text-[10px] text-gray-500">
                Customer WhatsApp
                <input
                  value={row.peerHandle}
                  onChange={(e) => onPeerHandleChange(e.target.value)}
                  inputMode="tel"
                  placeholder="e.g. 32477123456"
                  className={
                    "min-w-0 flex-1 border rounded px-1.5 py-0.5 bg-white text-gray-800 " +
                    (row.peerHandle.length >= 6 && row.peerHandle.length <= 15
                      ? "border-gray-200"
                      : "border-amber-300")
                  }
                  aria-label="Customer WhatsApp number"
                />
              </label>
              <label className="flex items-center gap-1.5 text-[10px] text-gray-500">
                Your name in export
                <input
                  value={row.selfName}
                  onChange={(e) => onSelfNameChange(e.target.value)}
                  placeholder="exactly as shown in _chat.txt"
                  className="min-w-0 flex-1 border border-gray-200 rounded px-1.5 py-0.5 bg-white text-gray-800"
                />
              </label>
              <label className="flex items-center gap-1.5 text-[10px] text-gray-500">
                Export timezone
                <input
                  value={row.importTimezone}
                  onChange={(e) => onTimezoneChange(e.target.value)}
                  placeholder="Europe/Brussels"
                  className="min-w-0 flex-1 border border-gray-200 rounded px-1.5 py-0.5 bg-white text-gray-800"
                />
              </label>
              {(!row.credentialId ||
                row.peerHandle.length < 6 ||
                row.peerHandle.length > 15 ||
                !row.selfName.trim() ||
                !isValidIanaTimezone(row.importTimezone)) && (
                <div className="text-[10px] text-amber-700">
                  Choose a line, customer number, your exact exported sender name, and a valid IANA timezone.
                </div>
              )}
            </div>
          )}
          {invalid && <div className={"text-[10px] mt-1 " + targetTone}>{targetText}</div>}

          {pickerOpen && (
            <ContactPicker
              coreName={row.parsed.coreName}
              contacts={contacts}
              onPick={onPickContact}
              onCreateNew={onCreateNew}
            />
          )}
        </div>
        <button
          type="button"
          onClick={onRemove}
          className="text-gray-300 hover:text-red-600 text-[14px] leading-none shrink-0"
          aria-label="Remove"
          title="Remove from list"
        >
          ×
        </button>
      </div>
    </div>
  );
}

function isValidIanaTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value.trim() }).format();
    return value.trim().length > 0;
  } catch {
    return false;
  }
}

function ContactPicker({
  coreName,
  contacts,
  onPick,
  onCreateNew,
}: {
  coreName: string;
  contacts: LegacyContact[];
  onPick: (contactId: string, contactName: string, peerHandle: string) => void;
  onCreateNew: () => void;
}) {
  const [query, setQuery] = useState(coreName);
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return contacts.slice(0, 8);
    return contacts.filter((c) => nameOf(c).toLowerCase().includes(q)).slice(0, 8);
  }, [query, contacts]);

  return (
    <div className="mt-1.5 border border-gray-200 rounded-lg bg-white p-1.5 space-y-1">
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search contacts…"
        className="w-full text-[11px] border border-gray-200 rounded px-2 py-1 bg-white text-gray-800 outline-none focus:border-gray-400"
      />
      <div className="max-h-[140px] overflow-y-auto">
        <button
          type="button"
          onClick={onCreateNew}
          className="w-full text-left text-[11px] text-emerald-700 px-2 py-1 rounded hover:bg-emerald-50"
        >
          ＋ Create new contact “{coreName}”
        </button>
        {results.map((c) => (
          <button
            key={uuidOf(c)}
            type="button"
            onClick={() => onPick(uuidOf(c), nameOf(c), peerOf(c))}
            className="w-full text-left text-[11px] text-gray-800 px-2 py-1 rounded hover:bg-gray-50 flex items-center justify-between gap-2"
          >
            <span className="truncate">{nameOf(c)}</span>
            <span className="text-[9px] text-gray-400 uppercase shrink-0">{entsOf(c).join(" ")}</span>
          </button>
        ))}
        {results.length === 0 && <div className="text-[10px] text-gray-400 px-2 py-1">No contacts match.</div>}
      </div>
    </div>
  );
}

function ImportJobRow({
  job,
  onRow,
}: {
  job: ImportJob;
  onRow: (rowId: string, row: ZipImportRow) => void;
}) {
  // Always subscribe — useZipImportStatus(null) is a safe no-op until the row
  // exists, then streams the worker's parse/write progress.
  const row = useZipImportStatus(job.rowId);
  const locale = readLocaleFromStorage();
  // Report the live row up so the parent can show ONE batch-wide headline.
  useEffect(() => {
    if (job.rowId && row) onRow(job.rowId, row);
  }, [job.rowId, row, onRow]);

  // Client-side upload phase (or a hard upload failure) owns the row until the
  // worker takes over.
  if (job.phase === "failed") {
    return (
      <JobShell
        title={job.displayName}
        entity={job.entity}
        right={<span className="text-[10px] font-medium text-red-600">Failed</span>}
      >
        <div className="text-[10px] text-red-700 leading-relaxed mt-1">{job.error}</div>
      </JobShell>
    );
  }
  if (!job.rowId || job.phase === "uploading" || job.phase === "waiting") {
    const pct = job.phase === "waiting" ? 0 : job.uploadPct;
    return (
      <JobShell
        title={job.displayName}
        entity={job.entity}
        right={
          <span className="text-[10px] font-medium text-gray-500 tabular-nums">
            {job.phase === "waiting" ? "waiting…" : `uploading ${pct}%`}
          </span>
        }
      >
        <Bar pct={pct} color="bg-gray-400" />
        <div className="text-[10px] text-gray-400 mt-1">large export — upload resumes if your connection drops</div>
      </JobShell>
    );
  }

  // Worker phase.
  const status = row?.status ?? "queued";
  const pct = row?.progress_pct ?? 0;
  if (status === "done") {
    return (
      <JobShell
        title={job.displayName}
        entity={job.entity}
        right={<span className="text-[10px] font-medium text-emerald-600">done</span>}
      >
        <Bar pct={100} color="bg-emerald-500" />
        <div className="text-[10px] text-gray-500 mt-1 tabular-nums">
          {row?.messages_imported ?? 0} imported · {row?.messages_skipped ?? 0} duplicates
          {(row?.attachments_imported ?? 0) > 0 ? ` · ${row?.attachments_imported} media` : ""}
        </div>
      </JobShell>
    );
  }
  if (status === "failed") {
    return (
      <JobShell
        title={job.displayName}
        entity={job.entity}
        right={<span className="text-[10px] font-medium text-red-600">Failed</span>}
      >
        <div className="text-[10px] text-red-700 leading-relaxed mt-1">{row?.last_error ?? "Import failed."}</div>
      </JobShell>
    );
  }
  const label =
    status === "queued"
      ? "queued — worker starting…"
      : status === "parsing"
        ? "reading the chat…"
        : row?.messages_total
          ? `writing ${formatNumber(row.messages_imported ?? 0, { locale })} / ${formatNumber(row.messages_total, { locale })}`
          : "writing messages…";
  return (
    <JobShell
      title={job.displayName}
      entity={job.entity}
      right={
        <span className="text-[10px] font-medium text-amber-600 tabular-nums">
          {formatNumber(pct, { maxDecimals: 0, locale })}%
        </span>
      }
    >
      <Bar pct={pct} color="bg-amber-400" />
      <div className="text-[10px] text-gray-400 mt-1">{label}</div>
    </JobShell>
  );
}

function JobShell({
  title,
  entity,
  right,
  children,
}: {
  title: string;
  entity: EntityTag;
  right: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="border border-gray-200 rounded-lg bg-white p-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 truncate">
          <span className="text-[12px] font-medium text-gray-900">{title}</span>
          <span className="text-[10px] text-gray-400"> → {ENTITY_LABEL.get(entity) ?? entity.toUpperCase()}</span>
        </div>
        {right}
      </div>
      {children}
    </div>
  );
}

function Bar({ pct, color }: { pct: number; color: string }) {
  return (
    <div className="mt-1.5 h-1.5 rounded bg-gray-100 overflow-hidden">
      <div className={"h-full transition-all " + color} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  );
}

/* ── Overall batch progress + time-left ─────────────────────────────────────
   One headline for the whole drop: "importing 3 of 12 · 43% · ~4 min left".
   Counts (imported / media / duplicates / failed) are EXACT from the live rows;
   the bar + ETA are estimates that sharpen as real throughput comes in. */
function OverallProgress({
  jobs,
  liveRows,
}: {
  jobs: ImportJob[];
  liveRows: Record<string, ZipImportRow>;
}) {
  const locale = readLocaleFromStorage();
  let imported = 0;
  let duplicates = 0;
  let media = 0;
  let totalMsgs = 0;
  let failed = 0;
  let doneChats = 0;
  let pctSum = 0;
  for (const job of jobs) {
    const row = job.rowId ? liveRows[job.rowId] : undefined;
    const settledFail = job.phase === "failed" || row?.status === "failed";
    const done = row?.status === "done" || row?.status === "reversed";
    if (done) doneChats += 1;
    else if (settledFail) {
      failed += 1;
      doneChats += 1;
    }
    imported += row?.messages_imported ?? 0;
    duplicates += row?.messages_skipped ?? 0;
    media += row?.attachments_imported ?? 0;
    totalMsgs += row?.messages_total ?? 0;
    const p = settledFail || done ? 1 : row ? (row.progress_pct ?? 0) / 100 : (job.uploadPct / 100) * 0.5;
    pctSum += p;
  }
  const pct = jobs.length ? Math.round((pctSum / jobs.length) * 100) : 0;
  const active = doneChats < jobs.length;
  const eta = useBatchEta(imported, totalMsgs, active);

  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
      <div className="flex items-baseline justify-between gap-2 flex-wrap">
        <span className="text-[13px] font-semibold text-gray-900 tabular-nums">
          {active
            ? `Importing ${Math.min(doneChats + 1, jobs.length)} of ${jobs.length} chat${jobs.length === 1 ? "" : "s"}`
            : `Imported ${jobs.length} chat${jobs.length === 1 ? "" : "s"}`}
          {" · "}
          {pct}%
        </span>
        {active && eta && <span className="text-[12px] font-medium text-amber-600 tabular-nums">{eta}</span>}
      </div>
      <div className="mt-2 h-1.5 rounded bg-gray-200 overflow-hidden">
        <div
          className={"h-full transition-all " + (active ? "bg-amber-400" : "bg-emerald-500")}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="mt-2 flex gap-4 flex-wrap text-[10px] text-gray-500 tabular-nums">
        <span>
          <b className="text-gray-700 font-semibold">{formatNumber(imported, { locale })}</b> imported
        </span>
        {media > 0 && (
          <span>
            <b className="text-gray-700 font-semibold">{formatNumber(media, { locale })}</b> media
          </span>
        )}
        {duplicates > 0 && (
          <span>
            <b className="text-gray-700 font-semibold">{formatNumber(duplicates, { locale })}</b> duplicates
          </span>
        )}
        {failed > 0 && (
          <span className="text-red-600">
            <b className="font-semibold">{failed}</b> failed
          </span>
        )}
      </div>
    </div>
  );
}

/** Live "~N min left" from observed write throughput over a rolling ~20s
 *  window — no ETA until enough real samples land (never a wild first guess). */
function useBatchEta(imported: number, total: number, active: boolean): string {
  const [eta, setEta] = useState("");
  const samples = useRef<{ t: number; n: number }[]>([]);
  useEffect(() => {
    if (!active || total <= 0) {
      setEta("");
      samples.current = [];
      return;
    }
    const now = Date.now();
    const s = samples.current;
    s.push({ t: now, n: imported });
    while (s.length > 1 && now - s[0].t > 20000) s.shift();
    const first = s[0];
    const dt = (now - first.t) / 1000;
    const dn = imported - first.n;
    if (dt < 2 || dn <= 0) {
      setEta("estimating…");
      return;
    }
    const rate = dn / dt; // messages per second
    const secs = Math.max(0, total - imported) / rate;
    if (secs < 5) setEta("almost done");
    else if (secs < 90) setEta(`~${Math.ceil(secs)} sec left`);
    else setEta(`~${Math.ceil(secs / 60)} min left`);
  }, [imported, total, active]);
  return eta;
}

function relTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const m = Math.floor((Date.now() - then) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString();
}

/* ── History — every import, newest first, each reversible ───────────────── */
function ImportHistory() {
  const rows = useRecentZipImports(50);
  if (rows.length === 0) {
    return (
      <div className="py-10 text-center text-[11px] text-gray-400">
        No imports yet. Chats you import will show up here — with an Undo.
      </div>
    );
  }
  return (
    <div className="space-y-1.5 max-h-[58vh] overflow-y-auto pt-1">
      {rows.map((r) => (
        <HistoryRow key={r.id} row={r} />
      ))}
    </div>
  );
}

function HistoryRow({ row }: { row: ZipImportRow }) {
  const locale = readLocaleFromStorage();
  const parsed = parseWhatsAppExportName(row.original_filename);
  const [confirming, setConfirming] = useState(false);
  const [preview, setPreview] = useState<ReversePreview | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isActive = row.status === "queued" || row.status === "parsing" || row.status === "writing";
  const canReverse = row.status === "done" || row.status === "failed";
  const isReversed = row.status === "reversed";
  const entityLabel = ENTITY_LABEL.get(row.entity as EntityTag) ?? row.entity.toUpperCase();

  async function openConfirm() {
    setConfirming(true);
    setPreview(null);
    setPreviewErr(null);
    setError(null);
    const res = await previewZipImportReverse(row.id);
    if ("error" in res) setPreviewErr(res.error);
    else setPreview(res);
  }

  async function doReverse() {
    setBusy(true);
    setError(null);
    const res = await reverseZipImport(row.id);
    setBusy(false);
    if ("error" in res) {
      setError(res.error);
      return;
    }
    setConfirming(false);
    const parts = [`Removed ${formatNumber(res.removed_messages, { locale })} message${res.removed_messages === 1 ? "" : "s"}`];
    if (res.deleted_contacts > 0) parts.push(`${res.deleted_contacts} contact${res.deleted_contacts === 1 ? "" : "s"}`);
    setDoneMsg(parts.join(" · ") + ".");
  }

  return (
    <div className="border border-gray-200 rounded-lg bg-white">
      <div className="flex items-start justify-between gap-2 p-2.5">
        <div className="min-w-0">
          <div className="text-[12px] font-medium text-gray-900 truncate">
            {parsed.displayName || row.original_filename}
          </div>
          <div className="text-[10px] text-gray-400 mt-0.5 tabular-nums">
            {relTime(row.created_at)}
            {" · "}
            {entityLabel}
            {(row.status === "done" || row.status === "reversed") &&
              ` · ${formatNumber(row.messages_imported, { locale })} messages${
                row.attachments_imported ? ` · ${formatNumber(row.attachments_imported, { locale })} media` : ""
              }`}
          </div>
          {row.status === "failed" && (
            <div className="text-[10px] text-red-600 mt-1 leading-relaxed">
              Import failed{row.last_error ? ` — ${row.last_error}` : ""}.
            </div>
          )}
          {isReversed && (
            <div className="text-[10px] text-gray-500 mt-1">
              Reversed
              {row.reverse_summary
                ? ` — removed ${formatNumber(row.reverse_summary.removed_messages, { locale })} messages${
                    row.reverse_summary.kept_conversations
                      ? `, kept ${row.reverse_summary.kept_conversations} you'd replied to`
                      : ""
                  }`
                : ""}
              .
            </div>
          )}
          {doneMsg && <div className="text-[10px] text-emerald-600 mt-1">{doneMsg}</div>}
        </div>
        <div className="shrink-0 flex items-center gap-1.5">
          {isActive && (
            <span className="text-[10px] font-medium text-amber-600 tabular-nums">
              importing {formatNumber(row.progress_pct, { maxDecimals: 0, locale })}%
            </span>
          )}
          {isReversed && (
            <span className="text-[10px] text-gray-400 border border-gray-200 rounded px-1.5 py-0.5">reversed</span>
          )}
          {canReverse && !confirming && (
            <button
              type="button"
              onClick={openConfirm}
              className="text-[11px] font-medium text-red-600 border border-red-200 rounded px-2 py-0.5 hover:bg-red-50"
            >
              Reverse
            </button>
          )}
        </div>
      </div>

      {confirming && (
        <div className="border-t border-red-100 bg-red-50 rounded-b-lg p-2.5">
          {previewErr ? (
            <div className="text-[10px] text-red-700">Couldn't check this import — {previewErr}</div>
          ) : !preview ? (
            <div className="text-[10px] text-gray-500">Checking exactly what this would remove…</div>
          ) : (
            <>
              <div className="text-[11px] font-semibold text-red-800">Reverse this import?</div>
              <div className="text-[10px] text-red-700 mt-1 leading-relaxed">
                Removes {formatNumber(preview.remove_messages, { locale })} message
                {preview.remove_messages === 1 ? "" : "s"}
                {preview.delete_conversations > 0 &&
                  `, ${preview.delete_conversations} conversation${
                    preview.delete_conversations === 1 ? "" : "s"
                  } it started`}
                {preview.delete_contacts > 0 &&
                  `, ${preview.delete_contacts} contact${preview.delete_contacts === 1 ? "" : "s"} it created`}
                .
              </div>
              {preview.keep_conversations > 0 && (
                <div className="text-[10px] text-emerald-700 mt-1">
                  ✓ Keeps {preview.keep_conversations} conversation
                  {preview.keep_conversations === 1 ? "" : "s"} you've replied to since.
                </div>
              )}
              {preview.mode === "best_effort" && (
                <div className="text-[10px] text-amber-700 mt-1">
                  This import predates Undo — reversed roughly, by whole conversation.
                </div>
              )}
              {error && <div className="text-[10px] text-red-700 mt-1">{error}</div>}
              <div className="flex gap-2 mt-2">
                <button
                  type="button"
                  onClick={() => setConfirming(false)}
                  disabled={busy}
                  className="text-[11px] bg-white border border-gray-300 rounded px-2.5 py-1 text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={doReverse}
                  disabled={busy || !preview.reversible}
                  className="text-[11px] bg-red-600 text-white rounded px-2.5 py-1 font-medium hover:bg-red-700 disabled:opacity-50"
                >
                  {busy ? "Reversing…" : "Reverse import"}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
