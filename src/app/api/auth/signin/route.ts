/* POST /api/auth/signin — sign in with a USERNAME (the email path never gets
 * here; the browser talks to GoTrue directly for that, unchanged).
 *
 * Body: { identifier: string, password: string }
 * 200:  { ok: true, session: { access_token, refresh_token } } — the browser
 *       hands this to supabase().auth.setSession(), which writes exactly the
 *       cookies the direct client path writes, so every server route's session
 *       handling is untouched.
 * 400:  { ok: false, error: "invalid_credentials" } — for EVERY failure.
 * 429:  { ok: false, error: "too_many_attempts" }
 *
 * ── The one rule this route exists to keep ──
 * An anonymous caller must not be able to learn whether a username exists.
 * "No such username", "malformed username", "wrong password" and "account
 * revoked" therefore return the identical status and body, and are padded to a
 * common floor so they can't be told apart by a stopwatch either. Nothing about
 * the resolved account — its email, its state — ever appears in a response or a
 * log line. The failure path is deliberately dumb; resist making it helpful.
 *
 * Brief: src/docs/briefs/username-or-email-login.md */

import { NextResponse } from "next/server";
import {
  anonAuthClient,
  resolveIdentifierToEmail,
  throttleKeyFor,
} from "@/lib/auth/loginIdentity.server";
import {
  clientIp,
  consumeLoginAttempt,
  padToFailureFloor,
} from "@/lib/auth/loginThrottle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/* An address in a reserved TLD that can never be registered — the dummy
   password check for identifiers that resolved to nothing, so an unknown
   username still costs the same GoTrue round trip a real one does. */
const NOWHERE_EMAIL = "redacted@example.invalid";

function invalidCredentials(): NextResponse {
  return NextResponse.json(
    { ok: false, error: "invalid_credentials" },
    { status: 400, headers: NO_STORE },
  );
}

export async function POST(req: Request): Promise<NextResponse> {
  const startedAt = Date.now();

  let body: { identifier?: unknown; password?: unknown };
  try {
    body = (await req.json()) as { identifier?: unknown; password?: unknown };
  } catch {
    return NextResponse.json(
      { ok: false, error: "invalid_credentials" },
      { status: 400, headers: NO_STORE },
    );
  }

  const identifier = typeof body.identifier === "string" ? body.identifier.trim() : "";
  /* Never trimmed — leading/trailing whitespace is part of a password. */
  const password = typeof body.password === "string" ? body.password : "";

  const verdict = consumeLoginAttempt(
    "signin",
    clientIp(req),
    throttleKeyFor(identifier),
  );
  if (!verdict.allowed) {
    return NextResponse.json(
      { ok: false, error: "too_many_attempts" },
      {
        status: 429,
        headers: { ...NO_STORE, "Retry-After": String(verdict.retryAfterSeconds) },
      },
    );
  }

  const gotrue = anonAuthClient();
  if (!gotrue) {
    return NextResponse.json(
      { ok: false, error: "not_configured" },
      { status: 503, headers: NO_STORE },
    );
  }

  /* Empty input is deliberately NOT short-circuited. It reveals nothing on its
     own, but an early return would make it the one failure branch that costs no
     password check — and "every failure costs exactly one check" is a rule
     worth keeping absolute rather than a rule with an exception someone later
     has to re-derive. An empty identifier resolves to nothing and falls into
     the dummy check below like any other miss. */
  const email = await resolveIdentifierToEmail(identifier);

  if (!email) {
    /* Nothing resolved, so no real password check will happen. Do the dummy one
       INSTEAD of a real one — never in addition to it, or a known username with
       a wrong password would cost two checks and an unknown one only a single
       check, re-opening by timing exactly what the identical body closes. */
    try {
      await gotrue.auth.signInWithPassword({ email: NOWHERE_EMAIL, password });
    } catch {
      /* An unreachable GoTrue is not a reason to answer differently. */
    }
    await padToFailureFloor(startedAt);
    return invalidCredentials();
  }

  let accessToken = "";
  let refreshToken = "";
  try {
    const { data, error } = await gotrue.auth.signInWithPassword({ email, password });
    /* Never log `error` — its text distinguishes "invalid credentials" from
       "email not confirmed" from "user banned", which is the whole secret. */
    if (!error && data.session) {
      accessToken = data.session.access_token;
      refreshToken = data.session.refresh_token;
    }
  } catch {
    /* Fall through to the identical failure. */
  }

  if (!accessToken || !refreshToken) {
    await padToFailureFloor(startedAt);
    return invalidCredentials();
  }

  return NextResponse.json(
    { ok: true, session: { access_token: accessToken, refresh_token: refreshToken } },
    { status: 200, headers: NO_STORE },
  );
}
