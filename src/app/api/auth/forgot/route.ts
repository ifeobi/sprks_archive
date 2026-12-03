/* POST /api/auth/forgot — send a password-reset link, given an email OR a
 * username.
 *
 * Body: { identifier: string }
 * 200:  { ok: true } — ALWAYS, whatever happened. Existing account, unknown
 *       username, malformed input, mailer down: one answer.
 * 429:  { ok: false, error: "too_many_attempts" }
 *
 * The reset link lands on /set-password, the page built for it. The response
 * never names the address it went to — echoing the resolved email back would
 * hand out the very mapping the login table exists to hide.
 *
 * Both identifier kinds are routed through here (not just usernames) so the
 * throttle below covers every reset attempt. That does mean GoTrue sees this
 * container's IP rather than the visitor's for recovery mail, so its own
 * per-IP limiter can no longer tell them apart — which is precisely why the
 * application-level limiter in front of it is keyed on the REAL client IP, and
 * is tighter than GoTrue's default.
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
import { requestOrigin } from "@/lib/net/requestOrigin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

function neutralOk(): NextResponse {
  return NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE });
}

export async function POST(req: Request): Promise<NextResponse> {
  const startedAt = Date.now();

  let identifier = "";
  try {
    const body = (await req.json()) as { identifier?: unknown };
    identifier = typeof body.identifier === "string" ? body.identifier.trim() : "";
  } catch {
    /* Even unparseable input gets the neutral answer — a 400 here would be a
       free signal that this request was shaped differently from the others. */
  }

  const verdict = consumeLoginAttempt(
    "forgot",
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

  /* Where the emailed recovery link points. Prefer the origin the DEPLOY
     configured over anything derived from this request's headers.
     `requestOrigin` reads x-forwarded-host, which is safe behind Traefik
     (it overwrites client-supplied forwarded headers) — but this is an
     ANONYMOUS endpoint whose output is a password-reset token in someone's
     inbox, so it should not depend on a proxy behaving as expected at all.
     With the env set, the destination is fixed and header-independent; with it
     unset (a bare local run) we fall back to the request, which is what the
     browser-side call used to do. */
  const configured =
    process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_APP_ORIGIN || "";
  const origin = configured ? configured.replace(/\/$/, "") : requestOrigin(req);
  const redirectTo = `${origin}/set-password`;

  try {
    const email = identifier ? await resolveIdentifierToEmail(identifier) : null;
    if (email) {
      const gotrue = anonAuthClient();
      if (gotrue) await gotrue.auth.resetPasswordForEmail(email, { redirectTo });
    }
  } catch {
    /* A mailer or network failure must look like every other outcome. */
  }

  /* Padded on the same floor as a failed sign-in: sending mail takes real time,
     and resolving nothing takes almost none. */
  await padToFailureFloor(startedAt);
  return neutralOk();
}
