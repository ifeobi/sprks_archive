/* Attachment helpers — sign short-lived URLs against the private
 * `email-attachments` Supabase Storage bucket so the UI can render
 * inbound + outbound media without exposing service-role credentials.
 *
 * Why this layer exists:
 *   - The bucket is private (migration 0048). Direct downloads need an
 *     authenticated request with a row-level grant, which doesn't work
 *     for <img src> or <a href>.
 *   - createSignedUrl mints a token-bearing URL that the browser can hit
 *     directly. 1 hour TTL by default — long enough for a conversation
 *     view to live without re-fetching, short enough that a copied URL
 *     can't be passed around forever.
 *
 * Used by:
 *   - useSignedAttachments hook (src/ui/desk/conversation) — inbox media
 *   - any future inbox surface rendering attachments inline */

"use client";

import { supabase, supabaseConfigured } from "@/lib/supabase/client";

const BUCKET = "email-attachments";
const DEFAULT_TTL_SECONDS = 60 * 60; // 1 hour — long enough for a panel sit

/** Mint a signed URL for one stored attachment. Returns null on any
 *  failure (env missing, expired token, missing file) — callers render
 *  a broken-link affordance instead of throwing into a render path. */
export async function getAttachmentSignedUrl(
  storagePath: string,
  ttlSeconds: number = DEFAULT_TTL_SECONDS,
): Promise<string | null> {
  if (!supabaseConfigured()) return null;
  const path = (storagePath ?? "").trim();
  if (!path) return null;
  try {
    const { data, error } = await supabase()
      .storage.from(BUCKET)
      .createSignedUrl(path, ttlSeconds);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  } catch {
    return null;
  }
}

/** Batch helper — mint signed URLs for many attachments in one call.
 *  Preserves input order; entries that fail come back null so the UI
 *  can still render the row with a "couldn't load" placeholder. */
export async function getAttachmentSignedUrls(
  storagePaths: string[],
  ttlSeconds: number = DEFAULT_TTL_SECONDS,
): Promise<Array<string | null>> {
  if (!supabaseConfigured() || storagePaths.length === 0) {
    return storagePaths.map(() => null);
  }
  try {
    const { data, error } = await supabase()
      .storage.from(BUCKET)
      .createSignedUrls(storagePaths, ttlSeconds);
    if (error || !data) return storagePaths.map(() => null);
    // createSignedUrls returns one entry per path, in the same order.
    type SignedEntry = { signedUrl: string | null; error: string | null; path: string | null };
    return (data as SignedEntry[]).map((entry) => entry.signedUrl ?? null);
  } catch {
    return storagePaths.map(() => null);
  }
}
