/* ═══ /api/ai-extract — server-side stone-list parser ═══

   Per incoming-stone-list.md §3. Three-input modal (Upload / Paste /
   AI detected) all funnel through aiExtractStones() in
   src/logic/intake/ai-extract.ts. That helper used to return canned
   demo rows on every call; this route gives it a real upstream so a
   pasted WhatsApp message or uploaded photo of a packing list
   actually goes to Claude vision + parses back to AiExtractedRow[].

   Wire:
     - When ANTHROPIC_API_KEY is set, calls Anthropic Messages API
       with claude-sonnet-4-5, includes a vision content block when
       a fileBase64 is provided.
     - When env is missing OR the upstream errors, returns 503 so the
       client falls back to the canned demo rows (preserves the
       offline / no-key demo flow).

   The route does NO formatting / post-processing — the model is
   prompted to return strict JSON matching the AiExtractedRow shape
   already used downstream. Server only parses + validates + forwards.

   Cost note: vision tokens are ~3x text tokens. A typical stone-list
   parse is 200-800 output tokens + 1-4k input tokens, ~$0.01-0.05.
   Latency 2-6s depending on file size.
*/

import { NextResponse } from "next/server";
import { resolveAgentModel } from "@/lib/ai/modelRouter.server";
import { requireAuthedUser } from "@/lib/auth/operatorIdentity.server";
import { anthropicFetch, anthropicConfigured } from "@/logic/agent/anthropicAuth";

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";

type RequestBody = {
  prompt?: string;
  /** Base64-encoded file body (without the data: prefix). When set,
      the request becomes multimodal — Claude reads the image / PDF in
      addition to any prompt text. */
  fileBase64?: string;
  /** Media type — "image/jpeg", "image/png", "image/webp", "application/pdf". */
  fileType?: string;
  /** Force the kind on every returned row — "diamond-single", "gem-single",
      "parcel", "jewel". Passed through to the prompt for tighter
      extraction. */
  forceKind?: string;
};

const SYSTEM_PROMPT = `You are a precision stone-list parser for SPRKS, a diamond / jewelry ERP.

INPUT: a WhatsApp message, email body, or photo / PDF of a packing list. Senders are agents (e.g. Mitul in Surat) or direct dealers (Antwerp / NYC / Mumbai / HK).

OUTPUT: ONLY a JSON object matching this exact shape:

{
  "rows": [
    {
      "kind": "diamond-single" | "gem-single" | "parcel" | "jewel",
      "lab": "GIA" | "IGI" | "HRD" | "GCAL" | "SSEF" | "GUB" | "GRS" | "AIGS" | "LOTUS" | "NONE",
      "reportNumber": "string or null",
      "confidence": 0.0-1.0,
      "fields": {
        "shape": "Round" | "Oval" | "Cushion" | "Princess" | "Emerald" | "Pear" | "Heart" | "Marquise" | "Radiant" | "Asscher" | "Other",
        "shapeCode": "RBC" | "OV" | "CU" | "PR" | "EM" | "PS" | "HT" | "MQ" | "RA" | "AS",
        "ct": number,
        "color": "D" | "E" | "F" | "G" | "H" | "I" | "J" | "K" | "L" | "M" | "FANCY",
        "clarity": "FL" | "IF" | "VVS1" | "VVS2" | "VS1" | "VS2" | "SI1" | "SI2" | "SI3" | "I1" | "I2" | "I3",
        "cut": "EX" | "VG" | "GD" | "FR" | "PR",
        "polish": "EX" | "VG" | "GD" | "FR",
        "symmetry": "EX" | "VG" | "GD" | "FR",
        "fluorescence": "NON" | "FNT" | "MED" | "STG" | "VST",
        "rap": number,
        "disc": number,
        "pct": number,
        "total": number
      }
    }
  ]
}

RULES:
- Return ONLY valid JSON — no prose, no markdown fences, no explanation.
- Each row needs at minimum: kind, confidence, fields.ct, fields.color, fields.clarity, fields.shape.
- If the lab / report number is unclear or missing, set lab to "NONE" and reportNumber to null.
- confidence reflects YOUR certainty per row — 0.95+ for clean machine-printed rows, 0.7-0.9 for messy handwriting, <0.5 for guesses you'd rather flag.
- Always normalize to the canonical shape codes (RBC not "Round Brilliant", OV not "Oval", etc).
- If the input is empty or unparseable, return { "rows": [] }.
- Numeric fields (ct, rap, disc, pct, total) MUST be numbers, not strings.
- Carat values use a period decimal in JSON ("3.01" not "3,01").
`;

export async function POST(req: Request): Promise<NextResponse> {
  /* Auth gate — each call spends the shared ANTHROPIC_API_KEY (~$0.01-0.05),
     so close it to anonymous callers. Read-only cost endpoint: any signed-in
     user is fine (no operator identity required). Mirrors the dmdx/* +
     cert-lookup hardening from 2026-06-15. */
  const auth = await requireAuthedUser();
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });

  let body: RequestBody;
  try {
    body = (await req.json()) as RequestBody;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }

  if (!anthropicConfigured()) {
    /* No key configured — client falls back to mock. 503 is the
       canonical "service unavailable, try again" code that the client
       can detect and downgrade gracefully. */
    return NextResponse.json(
      { ok: false, error: "ANTHROPIC_API_KEY not set on server — using mock fallback." },
      { status: 503 },
    );
  }

  // Model from the control-room registry (switchable; vision-capable default).
  const model = (await resolveAgentModel("doc-extract")).modelId;

  /* Build the user message — text prompt + optional vision block. */
  type ContentBlock =
    | { type: "text"; text: string }
    | { type: "image"; source: { type: "base64"; media_type: string; data: string } }
    | { type: "document"; source: { type: "base64"; media_type: string; data: string } };
  const content: ContentBlock[] = [];

  const userPrompt = [
    body.prompt?.trim() ?? "",
    body.forceKind ? `Force kind: "${body.forceKind}"` : "",
    "Parse the stone list above (and the attached image/PDF if present) into the JSON shape specified.",
  ].filter(Boolean).join("\n\n");
  content.push({ type: "text", text: userPrompt });

  if (body.fileBase64 && body.fileType) {
    if (body.fileType.startsWith("image/")) {
      content.push({
        type: "image",
        source: { type: "base64", media_type: body.fileType, data: body.fileBase64 },
      });
    } else if (body.fileType === "application/pdf") {
      content.push({
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data: body.fileBase64 },
      });
    }
    /* xlsx / csv files don't ship as a content block to Claude; the
       client converts them to text rows first and passes via `prompt`. */
  }

  const started = Date.now();
  try {
    const resp = await anthropicFetch("ai-extract", ANTHROPIC_URL, {
      method: "POST",
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content }],
      }),
    });

    if (!resp.ok) {
      const detail = await resp.text();
      return NextResponse.json(
        { ok: false, error: `Anthropic API ${resp.status}: ${detail.slice(0, 200)}` },
        { status: 502 },
      );
    }

    type AnthropicTextBlock = { type: "text"; text: string };
    type AnthropicResponse = { content?: AnthropicTextBlock[]; usage?: { input_tokens: number; output_tokens: number } };
    const data = (await resp.json()) as AnthropicResponse;
    const textBlock = data.content?.find((c) => c.type === "text");
    if (!textBlock) {
      return NextResponse.json({ ok: false, error: "No text content in Anthropic response" }, { status: 502 });
    }

    /* Strip any markdown fences Claude might add despite the instruction. */
    let json = textBlock.text.trim();
    json = json.replace(/^```(?:json)?\s*\n?/i, "").replace(/\n?```\s*$/i, "").trim();

    let parsed: { rows?: unknown[] };
    try {
      parsed = JSON.parse(json) as { rows?: unknown[] };
    } catch {
      return NextResponse.json(
        { ok: false, error: `Model returned non-JSON: ${json.slice(0, 200)}` },
        { status: 502 },
      );
    }

    const latencyMs = Date.now() - started;
    /* Rough cost calc: claude-sonnet-4-5 list price as of 2026-05.
       Input: $3/MT, Output: $15/MT. Vision: same as text. */
    const usage = data.usage ?? { input_tokens: 0, output_tokens: 0 };
    const costEur = +(((usage.input_tokens * 3 + usage.output_tokens * 15) / 1_000_000) * 0.93).toFixed(4);

    return NextResponse.json({
      ok: true,
      rows: parsed.rows ?? [],
      modelUsed: model,
      latencyMs,
      costEur,
      tokensUsed: usage,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: `Anthropic call failed: ${err instanceof Error ? err.message : String(err)}` },
      { status: 502 },
    );
  }
}
