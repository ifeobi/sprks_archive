/* Supabase client — single browser-side instance.
   Uses NEXT_PUBLIC_SUPABASE_URL + NEXT_PUBLIC_SUPABASE_ANON_KEY from
   .env.local (see .env.local.example). The anon key is safe to ship to
   the browser; row-level security (RLS) policies on each table enforce
   per-user access. */

"use client";

import { createBrowserClient } from "@supabase/ssr";

let _client: ReturnType<typeof createBrowserClient> | undefined;

export function supabase() {
  if (typeof window === "undefined") {
    throw new Error("supabase() is browser-only — call createServerClient in server components");
  }
  if (!_client) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !anonKey) {
      throw new Error(
        "Supabase env vars missing. Copy .env.local.example → .env.local and fill in your keys."
      );
    }
    _client = createBrowserClient(url, anonKey);
  }
  return _client;
}

/** True when env vars are wired. Use to gracefully degrade (show login
    screen vs. legacy localStorage mode) while Supabase is being set up. */
export function supabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );
}

/** Normalize a `.rpc()`/query `error` into a REAL `Error` instance before
    throwing it. postgrest-js only wraps the response body in its
    `PostgrestError` class (which extends `Error`) when `.throwOnError()` was
    explicitly chained; the default `{ data, error }` contract instead
    returns the raw `JSON.parse(body)` result — a plain object with
    `message`/`details`/`hint`/`code`, never an `Error`. `throw error` on
    that plain object means every `catch (err) { err instanceof Error ? … }`
    pattern downstream falls through to `String(err)`, which stringifies a
    plain object to the useless literal "[object Object]" — silently
    swallowing the exact refusal reason a RAISE EXCEPTION was written to
    surface (caught 2026-07-27 in the void-reversing-entries build: every
    void/reverse refusal read as "[object Object]" in the UI toast until
    call sites threw through this instead of the raw error). Call this at
    every RPC throw site rather than `throw error` directly. */
export function rpcError(error: unknown, fallback = "Request failed"): Error {
  if (error instanceof Error) return error;
  const message =
    error && typeof error === "object" && "message" in error && typeof error.message === "string"
      ? error.message
      : fallback;
  return new Error(message);
}
