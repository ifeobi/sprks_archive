/* The FE's Codex door — every OpenAI-model call the UI makes leaves through
 * here, answered in Anthropic's shape.
 *
 * HARD RULE (Ife, 2026-08-07): OpenAI models run on the ChatGPT-subscription
 * OAuth lane ONLY. When the plan window is exhausted the call is BLOCKED with
 * the reset time — there is NO api.openai.com / OPENAI_API_KEY fallback on
 * this path, by design, ever.
 *
 * Mirror of sprks-worker/src/ai/openaiBridge.ts (transport, SSE assembly,
 * window hard-stop) minus two things the worker owns exclusively: token
 * REFRESH (the FE only re-reads the credential row on a 401) and the
 * ai_billing_status ceiling upsert (one writer keeps the meter coherent).
 */

import { codexCredentials } from "./codexAuth.server";
import {
  toResponsesRequest,
  toAnthropicResponse,
  toAnthropicError,
  nonAnswerReason,
  type AnthRequest,
  type OpenAiResponse,
} from "./codexTranslate";

const CODEX_RESPONSES_URL = "https://chatgpt.com/backend-api/codex/responses";

/** ChatGPT-account model gate — ids verified on the OAuth lane (2026-08-06).
 *  Anything else maps to the nearest accepted tier instead of 400ing. */
const CODEX_MODELS = new Set(["gpt-5.4-mini", "gpt-5.5"]);
export function toCodexModel(id: string): string {
  if (CODEX_MODELS.has(id)) return id;
  const m = id.toLowerCase();
  if (m.includes("nano") || m.includes("mini")) return "gpt-5.4-mini";
  return "gpt-5.5";
}

/* Per-instance window block — serverless instances live long enough for this
 * to spare the dead window a hammering; the durable meter is the worker's. */
let blockedUntilMs: number | null = null;
let planType: string | null = null;

/** Test hook. */
export function _resetCodexWindowForTests(): void {
  blockedUntilMs = null;
  planType = null;
}

function planLabel(): string {
  return planType ? `codex-${planType}` : "codex";
}

function num(v: string | null): number | null {
  if (v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Arm the local block off the x-codex-* headers when a window is exhausted. */
export function noteCodexHeaders(h: Headers): void {
  planType = h.get("x-codex-plan-type") ?? planType;
  const reached = h.get("x-codex-rate-limit-reached-type");
  const exhausted: number[] = [];
  for (const prefix of ["x-codex-primary", "x-codex-secondary"]) {
    const used = num(h.get(`${prefix}-used-percent`));
    const resetS = num(h.get(`${prefix}-reset-after-seconds`));
    if (used !== null && used >= 100 && resetS !== null) exhausted.push(Date.now() + resetS * 1000);
  }
  if (reached && reached.toLowerCase() !== "none" && exhausted.length === 0) {
    exhausted.push(Date.now() + 15 * 60 * 1000); // reached but no parsable reset — 15 min backoff
  }
  /* The LATEST reset, not the earliest (Codex [P2], 2026-08-07). When primary
     and secondary are both at 100% with different resets, BOTH have to recover
     before a call can succeed. Math.min unblocked at the first one, sent a
     request into a still-exhausted window, and reported a reset time that had
     already passed. */
  if (exhausted.length) blockedUntilMs = Math.max(...exhausted);
}

async function record(f: {
  source: string;
  model: string | null;
  httpStatus: number | null;
  errorType?: string | null;
  errorMessage?: string | null;
  blockedLocally?: boolean;
}): Promise<void> {
  try {
    const m = await import("@/lib/ai/failureLog.server");
    // billing_mode/plan_label stamp from the model id inside the logger —
    // a codex failure files against the codex wallet, never Claude's.
    await m.logAiFailureServer(f);
  } catch {
    /* telemetry must never break a call */
  }
}

/* AWAITED, not fire-and-forget (Codex [P2], 2026-08-07). These three paths —
   window blocked, no credential, untranslatable body — are the ONLY record of
   an outage that never left the machine: there is no provider response to log
   afterwards. In a Next serverless handler the runtime can freeze the instant
   the response is returned, so a `void`-launched insert is exactly the write
   most likely to be dropped, and precisely these outages would vanish from the
   health strip. anthropicAuth already documents the same rule for the same
   reason. Async return type is deliberate: it forces every call site to await. */
async function windowBlockedResponse(
  source: string,
  model: string,
  opts?: { alreadyRecorded?: boolean },
): Promise<Response> {
  const until = blockedUntilMs ? new Date(blockedUntilMs).toISOString() : "the window reset";
  const message =
    `sprks: Codex subscription window exhausted (plan ${planLabel()}) — call blocked until ${until}. ` +
    "No API-key fallback exists on this lane BY DESIGN (hard rule 2026-08-07).";
  if (!opts?.alreadyRecorded) {
    await record({
      source,
      model,
      httpStatus: 400,
      errorType: "rate_limit_error",
      errorMessage: message,
      blockedLocally: true,
    });
  }
  // 400 = terminal for every caller's retry classifier — park, don't loop.
  return new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message } }), {
    status: 400,
    headers: { "content-type": "application/json" },
  });
}

function errResponse(status: number, type: string, message: string): Response {
  return new Response(JSON.stringify({ type: "error", error: { type, message } }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Assemble a Responses object out of an SSE (or plain JSON) body — the FE
 *  twin of the worker's assembleSse.
 *
 *  Verified live 2026-08-07: on the codex backend the terminal
 *  `response.completed` event carries usage/status but an EMPTY `output`
 *  array — the completed items (messages AND function_calls) arrive one by
 *  one as `response.output_item.done` events. Collect those in order and
 *  graft them onto the terminal response when its own output is empty. */
export function assembleSse(raw: string): { response?: OpenAiResponse; error?: { message: string } } {
  const trimmed = raw.trimStart();
  if (trimmed.startsWith("{")) {
    try {
      const j = JSON.parse(trimmed) as Record<string, unknown>;
      if (j && typeof j === "object" && "output" in j) return { response: j as OpenAiResponse };
      if (j && typeof j === "object" && "response" in j) return { response: j.response as OpenAiResponse };
      return { error: { message: `codex: unrecognised JSON body — ${trimmed.slice(0, 200)}` } };
    } catch {
      /* fall through to SSE scan */
    }
  }
  type OutputItem = NonNullable<OpenAiResponse["output"]>[number];
  const doneItems: OutputItem[] = [];
  let terminal: OpenAiResponse | undefined;
  let lastWithResponse: OpenAiResponse | undefined;
  let failed: { message: string } | undefined;
  /* An output item we could not parse is a HOLE, not noise (Codex [P1],
     2026-08-07). This backend's terminal event carries an empty output, so the
     assembled answer IS the collected done-items — drop one silently and the
     agent executes a SUBSET of the tool calls the model asked for, with no
     signal that anything went missing. Count them and fail closed below. */
  let droppedItems = 0;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const j = JSON.parse(payload) as {
        type?: string;
        item?: OutputItem;
        response?: OpenAiResponse & { error?: { message?: string } };
      };
      if (j.type === "response.output_item.done") {
        if (j.item) doneItems.push(j.item);
        else droppedItems += 1; // a done event with no item is a hole too
      }
      if (j.type === "response.failed") {
        failed = { message: j.response?.error?.message ?? "codex: response.failed" };
      }
      if (j.response && (j.type === "response.completed" || j.type === "response.incomplete")) {
        terminal = j.response;
      } else if (j.response) {
        lastWithResponse = j.response;
      }
    } catch {
      /* A line we cannot parse is only safe to skip if it was never going to
         carry an output item. Anything else is a hole in the answer. */
      if (payload.includes("response.output_item.done")) droppedItems += 1;
    }
  }
  if (failed) return { error: failed };
  /* A TERMINAL EVENT IS REQUIRED (Codex [P2], 2026-08-07). `lastWithResponse`
     used to be accepted as a fallback, which meant a connection dropped after
     response.created — or midway through the output_item.done run — assembled
     into a "successful" response carrying empty output, zero usage, or WORSE a
     partial set of tool calls the agent would then execute as if the model had
     finished asking for them. A truncated stream is a transport failure, not an
     answer: return no response so the caller emits a retryable 502. */
  if (terminal) {
    const terminalHasOwnOutput = !!terminal.output && terminal.output.length > 0;
    if (droppedItems > 0 && !terminalHasOwnOutput) {
      /* The terminal event cannot repair the gap — its own output is empty, so
         the collected items are all we have and we know some are missing. */
      return {
        error: {
          message: `codex: ${droppedItems} unreadable output item(s) — the answer is incomplete, not empty`,
        },
      };
    }
    if (!terminalHasOwnOutput && doneItems.length) terminal.output = doneItems;
    return { response: terminal };
  }
  return {
    error: {
      message: lastWithResponse
        ? "codex: stream ended before response.completed/incomplete — truncated, not an answer"
        : "codex: no terminal event in SSE body",
    },
  };
}

/** Send an Anthropic-shaped request over the Codex OAuth lane; answer in
 *  Anthropic's shape (a fetch-compatible Response). Drop-in for the routing
 *  branch in anthropicAuth.anthropicFetch. */
export async function codexFetch(source: string, body: AnthRequest): Promise<Response> {
  const model = body.model;

  if (blockedUntilMs !== null) {
    if (Date.now() < blockedUntilMs) return await windowBlockedResponse(source, model);
    blockedUntilMs = null; // reset passed — try again
  }

  const cred = await codexCredentials();
  if (!cred) {
    const message =
      "sprks: Codex OAuth credential not configured (ai_provider_credentials row / CODEX_OAUTH_TOKEN)";
    await record({
      source,
      model,
      httpStatus: 401,
      errorType: "authentication_error",
      errorMessage: message,
      blockedLocally: true,
    });
    return errResponse(401, "authentication_error", message);
  }

  let translated: Record<string, unknown>;
  try {
    translated = toResponsesRequest(body);
  } catch (err) {
    // A shape we cannot faithfully translate — fail LOUD, never drop intent.
    const message = err instanceof Error ? err.message : String(err);
    await record({
      source,
      model,
      httpStatus: 400,
      errorType: "invalid_request_error",
      errorMessage: message,
      blockedLocally: true,
    });
    return errResponse(400, "invalid_request_error", message);
  }
  translated.model = toCodexModel(model);
  translated.stream = true; // the codex backend answers SSE; assembled below
  // The codex backend rejects sampling/budget params the public Responses API
  // takes ("Unsupported parameter", live probe 2026-08-07).
  delete translated.max_output_tokens;
  delete translated.temperature;

  const doSend = async (token: string, accountId: string | null): Promise<Response> => {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "text/event-stream",
      authorization: `Bearer ${token}`,
      "OpenAI-Beta": "responses=experimental",
      originator: "codex_cli_rs",
      session_id: crypto.randomUUID(),
    };
    if (accountId) headers["chatgpt-account-id"] = accountId;
    return fetch(CODEX_RESPONSES_URL, { method: "POST", headers, body: JSON.stringify(translated) });
  };

  let res: Response;
  try {
    res = await doSend(cred.token, cred.accountId);
    if (res.status === 401) {
      // The worker may have rotated the token since our cached read — one
      // fresh row read, one retry. The FE never refreshes the token itself.
      const fresh = await codexCredentials({ fresh: true });
      if (fresh && fresh.token !== cred.token) res = await doSend(fresh.token, fresh.accountId);
    }
  } catch (err) {
    await record({
      source,
      model,
      httpStatus: null,
      errorType: "transport",
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err; // telemetry never swallows an error
  }

  try {
    noteCodexHeaders(res.headers);
  } catch {
    /* telemetry must never affect the call */
  }

  /* Reading the body is its own failure point (Codex [P2], 2026-08-07). The
     transport catch above only covers fetch() itself; on a stream socket reset
     AFTER headers arrive, fetch resolves and this rejects — outside every
     guard. The caller saw an error and the health strip saw nothing, which is
     the most common shape of a codex outage. */
  let raw: string;
  try {
    raw = await res.text();
  } catch (err) {
    const message = `codex: stream body failed mid-read — ${err instanceof Error ? err.message : String(err)}`;
    await record({ source, model, httpStatus: res.status, errorType: "transport", errorMessage: message });
    return errResponse(502, "api_error", message);
  }

  if (!res.ok) {
    if (res.status === 429) {
      /* The request DID leave the machine — record it as the upstream 429 it
         was (Codex [P2], 2026-08-07). Routing straight into
         windowBlockedResponse filed it as a local 400 block, and the health
         snapshot counts provider ceilings by http_status=429 separately from
         local blocks: the control room showed zero rate-limit failures on the
         exact day the plan window ran out. The local-block shape is for the
         LATER calls that never leave the process. */
      await record({
        source,
        model,
        httpStatus: 429,
        errorType: "rate_limit_error",
        errorMessage: `sprks: Codex returned 429 (plan ${planLabel()}) — window exhausted upstream`,
      });
      return await windowBlockedResponse(source, model, { alreadyRecorded: true });
    }
    /* Scrub BEFORE the body leaves this function (Codex [P1], 2026-08-07). The
       Codex bearer is a JWT and a gateway can echo the Authorization header
       back inside a 4xx body; that body is returned to the caller AND stored in
       ai_call_failures. failureLog scrubs what it writes, but the Response
       returned here bypasses it entirely. */
    const { scrubSecrets } = await import("@/lib/ai/failureLog.server");
    /* Scrub the RAW body FIRST, then translate (Codex [P1], round 2).
       toAnthropicError slices a non-JSON body to 500 characters, which can cut
       a JWT's signature off mid-token — scrubbing only the result meant the
       surviving header+payload no longer looked like a JWT to any pattern
       expecting all three segments. Scrub while the credential is still whole,
       and again after, so neither order of damage can leak it. */
    const anthShaped = scrubSecrets(toAnthropicError(res.status, scrubSecrets(raw)));
    let type: string | null = null;
    let message: string | null = null;
    try {
      const p = JSON.parse(anthShaped) as { error?: { type?: string; message?: string } };
      type = p.error?.type ?? null;
      message = p.error?.message ?? null;
    } catch {
      /* keep nulls — the status still lands */
    }
    await record({ source, model, httpStatus: res.status, errorType: type, errorMessage: message });
    return new Response(anthShaped, { status: res.status, headers: { "content-type": "application/json" } });
  }

  const assembled = assembleSse(raw);
  if (!assembled.response) {
    const message = `codex: unreadable 200 body — ${assembled.error?.message ?? "unknown"}`;
    await record({ source, model, httpStatus: 200, errorType: "api_error", errorMessage: message });
    return errResponse(502, "api_error", message);
  }

  /* A refusal or a content-filter stop arrives as a healthy 200 with no usable
     answer. Translate that into a real error HERE, where the raw Responses
     shape still exists — one layer up, the Anthropic-shaped body has already
     lost the refusal part and the incomplete reason, and every caller would
     report "the model returned malformed JSON" for what is actually a
     deliberate decline. dev's 08-06 guard, moved to the new transport. */
  const refused = nonAnswerReason(assembled.response);
  if (refused) {
    const filtered = assembled.response.incomplete_details?.reason === "content_filter";
    const message = `sprks: Codex returned no usable answer — ${refused}`;
    await record({
      source,
      model,
      httpStatus: 200,
      errorType: filtered ? "content_filter" : "refusal",
      errorMessage: message,
    });
    // 400, not 502: the model answered deliberately. Retrying reproduces it.
    return errResponse(400, "invalid_request_error", message);
  }

  return new Response(JSON.stringify(toAnthropicResponse(assembled.response)), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}
