"use client";

/* Read-only repo over public.website_uploads — the website-intake feed the Desk
   "Needs filing" tray merges in alongside WhatsApp/email files. Brief:
   src/docs/briefs/file-organizing-system.md (Stage 3).

   The browser only READS (writes are service-role from the intake endpoint), and
   entity scope is enforced by Postgres RLS (website_uploads_read_scoped:
   `entity = any(current_user_entities())`) — so we don't filter by entity here;
   the caller only ever sees rows its entity may read. Each row projects to the
   SAME InboundFileItem contract a message attachment does (src/data/filing.ts,
   source.kind='website'), so the tray + filing flow are identical. */

import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { resilientSubscribe } from "@/lib/supabase/resilientChannel";
import { normalizeInboundFile, type InboundFileItem } from "@/data/filing";

/* The website_uploads columns we read (snake_case rows from Supabase). */
type WebsiteUploadRow = {
  id: string;
  site: string;
  upload_id: string;
  entity: string;
  sender_handle: string | null;
  sender_name: string | null;
  filename: string;
  mime_type: string | null;
  size_bytes: number | null;
  url: string | null;
  storage_path: string | null;
  received_at: string | null;
  data: Record<string, unknown> | null;
};

const SELECT =
  "id, site, upload_id, entity, sender_handle, sender_name, filename, mime_type, size_bytes, url, storage_path, received_at, data";

/** Project one website_uploads row into the tray's InboundFileItem contract.
    Exported so the projection is unit-testable against a plain row object. */
export function rowToInboundFileItem(row: WebsiteUploadRow): InboundFileItem {
  const file =
    normalizeInboundFile({
      filename: row.filename,
      mimeType: row.mime_type ?? "application/octet-stream",
      sizeBytes: row.size_bytes ?? 0,
      url: row.url,
      storagePath: row.storage_path ?? undefined,
      // Carry the AI-type hint through when the intake metadata recorded one.
      type: (row.data && (row.data as { type?: string }).type) || undefined,
    }) ?? {
      filename: row.filename,
      mimeType: row.mime_type ?? "application/octet-stream",
      sizeBytes: row.size_bytes ?? 0,
      url: row.url,
    };
  return {
    id: row.id,
    source: {
      kind: "website",
      site: row.site,
      uploadId: row.upload_id,
      channel: "web_chat",
    },
    senderHandle: row.sender_handle,
    senderName: row.sender_name,
    entity: row.entity,
    file,
    receivedAt: row.received_at ?? new Date().toISOString(),
  };
}

/** Fetch website uploads as InboundFileItems, newest first. Returns [] when
    Supabase isn't configured (prototype). THROWS on a real read error so the
    caller can surface "the website channel is unavailable" instead of masking it
    as an empty tray ("All caught up") — useLiveInboundFiles catches it separately
    so a website-feed failure never blanks the message-sourced items. */
export async function fetchWebsiteUploads(limit = 500): Promise<InboundFileItem[]> {
  if (!supabaseConfigured()) return [];
  const { data, error } = await supabase()
    .from("website_uploads")
    .select(SELECT)
    .order("received_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`website_uploads read failed: ${error.message}`);
  return ((data ?? []) as WebsiteUploadRow[]).map((r) => rowToInboundFileItem(r));
}

/** Realtime — fire `onChange` when a website upload lands / changes, so an open
    tray refreshes without a reload. */
export function subscribeToWebsiteUploads(onChange: () => void): () => void {
  if (!supabaseConfigured()) return () => {};
  return resilientSubscribe({
    name: "website_uploads:tray",
    build: (ch) =>
      ch.on(
        "postgres_changes",
        { event: "*", schema: "public", table: "website_uploads" },
        () => onChange(),
      ),
    onReconnect: () => onChange(),
    // Refetch once the subscription is actually live — closes the race where a row
    // inserted between the initial fetch and the first SUBSCRIBED is missed.
    reconcileOnSubscribe: true,
  });
}
