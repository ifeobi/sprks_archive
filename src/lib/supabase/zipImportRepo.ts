/* WhatsApp ZIP import repo + hook.
 *
 * Upload flow:
 *   1. UI picks files.
 *   2. For each: upload to Supabase Storage at zip-imports/<uuid>.zip.
 *   3. Insert a zip_imports row referencing the storage path.
 *   4. Subscribe to that row via realtime — surface progress + final
 *      count.
 *
 * The worker (sprks-worker on Coolify) picks the row up, parses,
 * writes messages to the Conversation, updates status → 'done'. */

"use client";

import { supabase } from "@/lib/supabase/client";
import { resilientSubscribe, subscribeTable } from "@/lib/supabase/resilientChannel";
import { useEffect, useState } from "react";
import * as tus from "tus-js-client";

/* Files above this go through the TUS resumable endpoint — the standard
 * single-POST path chokes on multi-GB exports (proxy body limits, one
 * network blip = start over). 6 MB chunks: Supabase's resumable endpoint
 * requires exactly this chunk size. */
const TUS_THRESHOLD_BYTES = 45 * 1024 * 1024;
const TUS_CHUNK_BYTES = 6 * 1024 * 1024;

export interface ZipImportRow {
  id: string;
  storage_path: string;
  original_filename: string;
  size_bytes: number;
  contact_id: string | null;
  contact_hint: string | null;
  conversation_id: string | null;
  credential_id: string | null;
  peer_handle: string | null;
  source_line: string | null;
  identity_version: number | null;
  import_timezone: string | null;
  self_name: string | null;
  entity: string;
  status: "queued" | "parsing" | "writing" | "done" | "failed" | "reversed";
  progress_pct: number;
  messages_total: number | null;
  messages_imported: number;
  messages_skipped: number;
  attachments_imported: number;
  last_error: string | null;
  skip_media: boolean;
  created_at: string;
  completed_at: string | null;
  reversed_at?: string | null;
  reverse_summary?: ReverseSummary | null;
}

/** What a reverse WOULD do (read-only preview for the confirm dialog). */
export interface ReversePreview {
  import_id: string;
  /** True when the import is finished and can still be reversed. */
  reversible: boolean;
  already_reversed: boolean;
  /** 'exact' = every message was stamped with this import id (imports after the
   *  reverse feature shipped). 'best_effort' = older import, reversed by
   *  conversation, which can't separate two imports into one conversation. */
  mode: "exact" | "best_effort";
  remove_messages: number;
  delete_conversations: number;
  trim_conversations: number;
  /** Conversations left untouched because they were used since the import. */
  keep_conversations: number;
  keep_messages: number;
  delete_contacts: number;
}

/** What a reverse actually did. */
export interface ReverseSummary {
  mode: "exact" | "best_effort";
  removed_messages: number;
  deleted_conversations: number;
  trimmed_conversations: number;
  kept_conversations: number;
  deleted_contacts: number;
  retained_media: boolean;
  reversed_at?: string;
}

export interface UploadZipInput {
  file: File;
  contactId?: string | null;
  contactHint?: string | null;  // cleaned contact name — the worker matches on this when contactId is null
  conversationId?: string | null;  // pre-resolved target thread; null lets the worker find/create one per contact
  credentialId: string;  // our connected WA line; required for live-thread continuity
  peerHandle: string;  // counterparty E.164 digits; required for live-thread continuity
  sourceLine?: string | null;  // source-line provenance parsed from the filename
  importTimezone: string;
  selfName: string;
  entity?: "br" | "oj" | "gd" | "aa" | "aj" | "hd" | "au" | "rg" | "ad" | "vh";
  skipMedia?: boolean;
}

/** Result of one upload — an explicit error string instead of a silent null,
 *  so the caller can surface the failure ON the row instead of a toast that
 *  hides behind the modal. */
export type UploadZipResult = { row: ZipImportRow } | { error: string };

/* ── Filename → routing hints ────────────────────────────────────────────────
   WhatsApp names an export "WhatsApp Chat - <contact>.zip". Operators often
   decorate the contact ("Mischa Kundel 🇩🇪 BR") and append the line the chat
   ran on ("… → +32477889019"). We parse the filename INSTANTLY (no unzip — safe
   for multi-GB exports) into: a cleaned name to match a contact, a display label,
   the source line for provenance, and whether it looks personal. */
export interface ParsedExportName {
  /** Decoration-stripped name to match against contacts ("Mischa Kundel"). */
  coreName: string;
  /** Human label for the row ("Mischa Kundel · BR"). */
  displayName: string;
  /** Role/decoration tag pulled off the end ("BR", "Privat") or null. */
  roleTag: string | null;
  /** The "→ +NNN" line the chat ran on, digits only, or null. */
  sourceLine: string | null;
  /** True when the filename decoration reads as a personal/private chat. */
  isPrivate: boolean;
}

/* Trailing tokens that are entity/brand codes or private/business markers —
   stripped off the end of a decorated contact label to recover the bare name. */
const EXPORT_ROLE_TOKENS = new Set([
  "br", "oj", "gd", "aa", "aj", "hd", "au", "rg", "ad", "vh",
  "privat", "private", "priv", "prive", "privé", "business", "biz",
  "work", "personal", "geschäftlich", "geschaftlich", "perso",
]);

export function parseWhatsAppExportName(filename: string): ParsedExportName {
  let base = filename.replace(/\.zip$/i, "").trim();
  // Drop the export prefix in its several forms.
  base = base.replace(/^WhatsApp Chat\s*(?:-|–|—|with|:)?\s*/i, "").trim();

  // Pull the "→ +NNN" source-line marker off the end.
  let sourceLine: string | null = null;
  const arrow = base.match(/\s*(?:→|->|➔|=>|»)\s*(\+?[\d ()/.\-]{5,})\s*$/);
  if (arrow && arrow.index !== undefined) {
    sourceLine = arrow[1].replace(/[^\d+]/g, "") || null;
    base = base.slice(0, arrow.index).trim();
  }

  const isPrivate = /(?:^|[\s\W])(privat|private|priv|prive|privé|personal|perso)(?:$|[\s\W])/i.test(base);

  // Strip emoji / flags / circled marks / stray symbols — keep letters (any
  // script), digits, spaces, and name punctuation.
  let core = base.replace(/[^\p{L}\p{N}\s'.\-+]/gu, " ").replace(/\s+/g, " ").trim();

  // Peel known role/decoration tokens off the end (repeat: "… BR" → "…").
  let roleTag: string | null = null;
  const parts = core.split(" ");
  while (parts.length > 1) {
    const tok = parts[parts.length - 1].toLowerCase().replace(/[^\p{L}]/gu, "");
    if (tok && EXPORT_ROLE_TOKENS.has(tok)) {
      roleTag = parts.pop() ?? null;
    } else break;
  }
  core = parts.join(" ").trim();
  if (!core) core = base.trim() || filename.replace(/\.zip$/i, "").trim();

  const displayName = roleTag ? `${core} · ${roleTag}` : core;
  return { coreName: core, displayName, roleTag, sourceLine, isPrivate };
}

export async function uploadZipImport(
  input: UploadZipInput,
  onProgress?: (pct: number) => void,
): Promise<UploadZipResult> {
  try {
    const sb = supabase();
    const id = (typeof crypto !== "undefined" && "randomUUID" in crypto)
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const { data: authData } = await sb.auth.getUser();
    const userId = authData.user?.id;
    if (!userId) return { error: "Upload requires a signed-in operator." };
    const storagePath = `${userId}/${id}.zip`;

    // Upload to Storage — TUS (chunked, retrying, resumable) for heavy
    // files; the plain single-POST path for small ones.
    if (input.file.size > TUS_THRESHOLD_BYTES) {
      const tusErr = await uploadViaTus(input.file, storagePath, onProgress);
      if (tusErr) {
        console.error("[zipImport] resumable upload failed", tusErr);
        return { error: `Upload failed — ${tusErr}` };
      }
    } else {
      const { error: uploadErr } = await sb.storage
        .from("zip-imports")
        .upload(storagePath, input.file, {
          contentType: "application/zip",
          cacheControl: "3600",
          upsert: false,
        });
      if (uploadErr) {
        console.error("[zipImport] storage upload failed", uploadErr);
        return { error: `Upload failed — ${uploadErr.message}` };
      }
      onProgress?.(100);
    }

    // Insert the row. contact_hint falls back to the cleaned export name so the
    // worker can still match a contact if the UI didn't pre-resolve one.
    const filename = input.file.name;
    const fallbackHint = parseWhatsAppExportName(filename).coreName;

    const { data, error: insertErr } = await sb
      .from("zip_imports")
      .insert({
        storage_path: storagePath,
        original_filename: filename,
        size_bytes: input.file.size,
        contact_id: input.contactId ?? null,
        contact_hint: input.contactHint ?? fallbackHint,
        conversation_id: input.conversationId ?? null,
        credential_id: input.credentialId,
        peer_handle: input.peerHandle,
        source_line: input.sourceLine ?? null,
        identity_version: 2,
        import_timezone: input.importTimezone.trim(),
        self_name: input.selfName.trim(),
        created_by: userId,
        entity: input.entity ?? "oj",
        skip_media: input.skipMedia ?? false,
      })
      .select("*")
      .single();
    if (insertErr) {
      console.error("[zipImport] row insert failed", insertErr);
      const { error: cleanupErr } = await sb.storage
        .from("zip-imports")
        .remove([storagePath]);
      if (cleanupErr) {
        console.error("[zipImport] orphan upload cleanup failed", cleanupErr);
      }
      return { error: `Couldn't queue the import — ${insertErr.message}` };
    }
    return { row: data as ZipImportRow };
  } catch (err) {
    // A thrown error here is exactly what made the old importer look dead —
    // the void-ed promise swallowed it. Return it so the row shows the failure.
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[zipImport] upload threw", err);
    return { error: `Upload error — ${msg}` };
  }
}

/** TUS resumable upload to Supabase Storage. Chunked (6 MB), retries on
 *  network blips mid-flight. Deliberately does NOT resume across page
 *  reloads (findPreviousUploads): each attempt mints a fresh objectName,
 *  so resuming an old fingerprint would write to a path the new
 *  zip_imports row doesn't reference. Returns an error string or null. */
async function uploadViaTus(
  file: File,
  storagePath: string,
  onProgress?: (pct: number) => void,
): Promise<string | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url) return "Supabase URL not configured";
  const { data } = await supabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) return "No signed-in session for resumable upload";
  return new Promise<string | null>((resolve) => {
        const upload = new tus.Upload(file, {
          endpoint: `${url}/storage/v1/upload/resumable`,
          retryDelays: [0, 3000, 10000, 30000, 60000],
          chunkSize: TUS_CHUNK_BYTES,
          removeFingerprintOnSuccess: true,
          /* NO `authorization` here — it is set in onBeforeRequest below and
           * ONLY there. tus-js-client's browser stack APPENDS what
           * setHeader() writes to a header already present in `headers`, so
           * declaring it in both places sent
           *   authorization: Bearer <jwt>, Bearer <jwt>
           * which is not a compact JWS: Storage rejected every resumable
           * upload with 403 "Invalid Compact JWS". Latent since the TUS path
           * landed 2026-07-07 — nothing over the 45 MB threshold had been
           * imported until the WhatsApp history run on 2026-08-04. */
          headers: {
            apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
            "x-upsert": "false",
          },
          /* A multi-GB upload outlives the ~1h session JWT — re-read the
           * (auto-refreshed) token per request so late chunks don't start
           * 401ing (Codex ship P2, 2026-07-07). */
          onBeforeRequest: async (req) => {
            const { data: fresh } = await supabase().auth.getSession();
            const t = fresh.session?.access_token ?? token;
            req.setHeader("authorization", `Bearer ${t}`);
          },
          uploadDataDuringCreation: true,
          metadata: {
            bucketName: "zip-imports",
            objectName: storagePath,
            contentType: "application/zip",
            cacheControl: "3600",
          },
          onError: (err) => resolve(err instanceof Error ? err.message : String(err)),
          onProgress: (sent, total) => {
            if (onProgress && total > 0) onProgress(Math.floor((sent / total) * 100));
          },
          onSuccess: () => resolve(null),
        });
        upload.start();
  });
}

/** Hook — tracks status of a single import row in realtime. */
export function useZipImportStatus(rowId: string | null): ZipImportRow | null {
  const [row, setRow] = useState<ZipImportRow | null>(null);

  useEffect(() => {
    if (!rowId) {
      setRow(null);
      return;
    }
    const sb = supabase();
    const pull = () =>
      sb
        .from("zip_imports")
        .select("*")
        .eq("id", rowId)
        .maybeSingle()
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .then(({ data }: any) => setRow(data as ZipImportRow | null));

    // Initial fetch.
    void pull();

    /* Realtime UPDATE subscription routed through resilientChannel's build
       escape hatch (it consumes payload.new + listens on a specific UPDATE
       event, so it is NOT a subscribeTable candidate). Reconnects on
       self-hosted Realtime drops; the unique channel name also avoids a two-tab
       collision the old fixed `zip-import-status-${rowId}` name caused. On
       reconnect/tab-wake, re-fetch the row so a status change that landed while
       the socket was dark is not missed. */
    return resilientSubscribe({
      name: `zip-import-status-${rowId}`,
      build: (ch) =>
        ch.on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "zip_imports", filter: `id=eq.${rowId}` },
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (payload: any) => setRow(payload.new as ZipImportRow),
        ),
      onReconnect: () => {
        void pull();
      },
    });
  }, [rowId]);

  return row;
}

/** Hook — lists recent imports (any status) for the imports drawer. */
export function useRecentZipImports(limit = 20): ZipImportRow[] {
  const [rows, setRows] = useState<ZipImportRow[]>([]);

  useEffect(() => {
    const sb = supabase();
    const fetch = () =>
      sb
        .from("zip_imports")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(limit)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .then(({ data }: any) => setRows((data ?? []) as ZipImportRow[]));

    void fetch();
    // Routed through resilientChannel's subscribeTable — the recent-imports
    // list reconnects + re-fetches the catch-up on self-hosted Realtime drops
    // (onReconnect defaults to the same fetch) instead of going stale.
    return subscribeTable("zip_imports", () => void fetch());
  }, [limit]);

  return rows;
}

/** Ask the DB exactly what reversing this import would remove vs keep — no
 *  writes. Powers the confirm dialog so the operator sees the blast radius
 *  before committing. */
export async function previewZipImportReverse(
  importId: string,
): Promise<ReversePreview | { error: string }> {
  try {
    const { data, error } = await supabase().rpc("zip_import_reverse_preview", {
      p_import_id: importId,
    });
    if (error) return { error: error.message };
    return data as ReversePreview;
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** Reverse an import: removes exactly what it added (messages it wrote,
 *  conversations + contacts it auto-created), keeping anything used since.
 *  One transaction in the DB; marks the import 'reversed'. */
export async function reverseZipImport(
  importId: string,
): Promise<ReverseSummary | { error: string }> {
  try {
    const { data, error } = await supabase().rpc("reverse_zip_import", {
      p_import_id: importId,
    });
    if (error) return { error: error.message };
    return data as ReverseSummary;
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
