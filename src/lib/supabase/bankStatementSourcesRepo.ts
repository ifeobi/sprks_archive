/* Bank statement sources repository — the admin allowlist of automated
   bank senders that feed the email-first bank-import lane.

   Schema in 0080_bank_statement_sources.sql. One row per (sender ×
   entity); many rows can point at the same entity (SBI sends from
   several automated addresses). The per-account-number → bank-GL
   mapping is resolved separately at parse time, so this row binds
   sender → entity, not sender → one GL.

   Soft-delete is via `archived_at` (timestamptz; null = active) — the
   row stays for audit, just disappears from the active view. The DB
   trigger auto-populates `created_by` from auth.uid() + bumps
   `updated_at`, so the client never sends those.

   Mirrors chartOfAccountsRepo.ts — same entity-scoped RLS fabric
   (current_user_entities()), same realtime subscription shape. */

"use client";

import { supabase } from "@/lib/supabase/client";
import { subscribeTable } from "@/lib/supabase/resilientChannel";

export type SourceEntity = "br" | "oj" | "gd";

/** How the worker derives the password to unlock an attached PDF.
    - none          → no password
    - static        → fixed password, stored encrypted (set server-side only)
    - last4_account → last 4 digits of the debited account number
    - first4_account→ first 4 digits of the account number
    - dob           → a date of birth (stored in dob_iso) */
export type PdfPasswordKind = "none" | "static" | "last4_account" | "first4_account" | "dob";

export type BankStatementSourceRow = {
  id: string;
  sender_address: string;
  entity: SourceEntity;
  label: string | null;
  pdf_password_kind: PdfPasswordKind;
  pdf_password_encrypted: string | null;
  dob_iso: string | null;
  require_spf_dkim: boolean;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
};

export type BankStatementSource = BankStatementSourceRow;

export const PASSWORD_KIND_LABELS: Record<PdfPasswordKind, string> = {
  none: "No password",
  last4_account: "Last 4 of account",
  first4_account: "First 4 of account",
  dob: "Date of birth",
  static: "Static password",
};

/** Static passwords must be encrypted with SPRKS_CRED_KEY before
    storage — that key is server-only, so this form can't set them yet.
    The other four kinds need no client-unavailable secret. */
export const PASSWORD_KINDS_SELECTABLE: PdfPasswordKind[] = [
  "none",
  "last4_account",
  "first4_account",
  "dob",
  "static",
];

export async function fetchSources(
  options: { includeArchived?: boolean } = {},
): Promise<BankStatementSource[]> {
  let q = supabase().from("bank_statement_sources").select("*");
  if (!options.includeArchived) q = q.is("archived_at", null);
  const { data, error } = await q
    .order("entity", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as BankStatementSource[];
}

export type SourceDraft = {
  sender_address: string;
  entity: SourceEntity;
  label?: string | null;
  pdf_password_kind: PdfPasswordKind;
  dob_iso?: string | null;
  require_spf_dkim?: boolean;
};

/** Create a new bank-sender allowlist row. `created_by` + timestamps
    are trigger-populated; never sent from the client. Static-kind
    passwords are NOT written here (no client-side SPRKS_CRED_KEY). */
export async function createSource(draft: SourceDraft): Promise<BankStatementSource> {
  const { data, error } = await supabase()
    .from("bank_statement_sources")
    .insert({
      sender_address: draft.sender_address.trim(),
      entity: draft.entity,
      label: draft.label?.trim() || null,
      pdf_password_kind: draft.pdf_password_kind,
      dob_iso: draft.pdf_password_kind === "dob" ? draft.dob_iso || null : null,
      require_spf_dkim: draft.require_spf_dkim ?? true,
    })
    .select("*")
    .single();
  if (error) throw error;
  return data as BankStatementSource;
}

export async function updateSource(
  id: string,
  patch: Partial<SourceDraft>,
): Promise<BankStatementSource> {
  const next: Record<string, unknown> = {};
  if (patch.sender_address !== undefined) next.sender_address = patch.sender_address.trim();
  if (patch.entity !== undefined) next.entity = patch.entity;
  if (patch.label !== undefined) next.label = patch.label?.trim() || null;
  if (patch.pdf_password_kind !== undefined) {
    next.pdf_password_kind = patch.pdf_password_kind;
    // clear dob when the rule no longer uses it
    if (patch.pdf_password_kind !== "dob") next.dob_iso = null;
  }
  if (patch.dob_iso !== undefined) next.dob_iso = patch.dob_iso || null;
  if (patch.require_spf_dkim !== undefined) next.require_spf_dkim = patch.require_spf_dkim;

  const { data, error } = await supabase()
    .from("bank_statement_sources")
    .update(next)
    .eq("id", id)
    .select("*")
    .single();
  if (error) throw error;
  return data as BankStatementSource;
}

/** Archive a source — soft delete. The row stays for audit; it just
    disappears from the active allowlist the worker matches against. */
export async function archiveSource(id: string): Promise<void> {
  const { error } = await supabase()
    .from("bank_statement_sources")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

export async function unarchiveSource(id: string): Promise<void> {
  const { error } = await supabase()
    .from("bank_statement_sources")
    .update({ archived_at: null })
    .eq("id", id);
  if (error) throw error;
}

/* Routed through resilientChannel's subscribeTable — reconnects + re-fetches
   on self-hosted Realtime drops. The unique channel name per call also lets
   the hook mount twice on one page (active + archived views) without Supabase
   rejecting a duplicate channel name. */
export function subscribeToSources(onChange: () => void): () => void {
  return subscribeTable("bank_statement_sources", onChange);
}
