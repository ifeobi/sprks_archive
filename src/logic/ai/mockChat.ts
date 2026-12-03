/* ═══ SPRKS AI v5 — mock chat responses ═══
   Phase A: canned responses that demonstrate the three proposal-card
   variants (answer / proposal / clarify). Phase G replaces this with
   real LLM calls via Ife's backend contracts (brief §13).

   The mock inspects the user's input text + attached files and picks
   a canned scenario. It's intentionally simple — demos the UX flow,
   not the intelligence. */

import type { ChatMessage, Proposal, AttachedFile, EntityId } from "@/logic/ai/chatTypes";
import {
  bankAccounts,
  cashBoxes,
  cryptoWallets,
  bankAccountsForEntity,
  bankTxnsForEntity,
  fmtAcct,
  fmtAcctK,
} from "@/data/accounting";
import { totalOpenAR, totalOpenAP, totalOverdueAR, documentsData } from "@/data/documents";
import { stonesData, stonesForEntity } from "@/data/stones";
import { getCockpitAlerts } from "@/ui/chrome/signals-compute";
import { formatNumber, formatMoney } from "@/lib/format";

/* ─── Helpers ─── */

function uid(prefix: string = "msg"): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function inferEntityFromScreen(activeScreen: string): EntityId {
  if (activeScreen.startsWith("oj") || activeScreen === "inbox") return "oj";
  if (activeScreen.startsWith("gd")) return "gd";
  return "br";
}

/* ─── Stub scenario detectors ─── */

function looksLikeCertDrop(text: string, files: AttachedFile[]): boolean {
  if (files.length === 0) return false;
  const pdfs = files.filter((f) => f.type === "application/pdf");
  return pdfs.length > 0;
}

function looksLikeCreateCommand(text: string): boolean {
  const t = text.toLowerCase();
  return (
    t.startsWith("/create") ||
    /(create|make|draft)\s+(a\s+)?(proforma|pro forma|invoice|quote|offer)/i.test(text)
  );
}

function looksLikeAskQuery(text: string): boolean {
  const t = text.toLowerCase();
  return (
    t.startsWith("/ask") ||
    /^(how much|what|where|show me|list|total|count)\b/.test(t) ||
    t.endsWith("?")
  );
}

function looksAmbiguous(text: string): boolean {
  // Clarify demo: trigger when user says "tatiana" (we have 2 in mock data)
  return /\btatiana\b/i.test(text) && !/\b(volkov|volkova)\b/i.test(text);
}

/* ─── Response generators ─── */

function buildCertDropResponse(activeScreen: string): Proposal {
  const entity = inferEntityFromScreen(activeScreen);
  const stones = [
    { id: "stone-pend-1", ct: 2.51, shape: "Oval", color: "D", clarity: "VVS2", lab: "GIA", rep: "2215089347" },
    { id: "stone-pend-2", ct: 3.01, shape: "Pear", color: "E", clarity: "VVS1", lab: "GIA", rep: "2215089358" },
  ];
  return {
    kind: "proposal",
    title: "Purchase Invoice PI-2026-099",
    body:
      "Extracted 2 stones from the attached certs. Resolved supplier from your history. Applied -27% average discount vs Rap list.",
    entity,
    entityChangeable: true,
    amount: "42.000 €",
    items: stones.map((s) => ({
      id: s.id,
      label: `${s.ct.toFixed(2).replace(".", ",")}ct ${s.shape} ${s.color} ${s.clarity}`,
      sub: `${s.lab} ${s.rep} · Rap list`,
    })),
    actions: [
      { label: "Review in form", variant: "primary" },
      { label: "Accept as-is", variant: "secondary" },
      { label: "Reject", variant: "secondary" },
    ],
    confidence: 0.92,
    scenario: {
      type: "cert-drop",
      stones,
      supplier: "Patel Exports",
      totalAmount: 42000,
      currency: "EUR",
      entity,
    },
  };
}

function buildProFormaResponse(activeScreen: string): Proposal {
  return {
    kind: "proposal",
    title: "Pro Forma PF-2026-042",
    body:
      "Resolved Tatiana Volkov (VIP, BR). Stone PS25-EAP matched. Pricing -28% Rap per her historical band. Terms 50% upfront (her default).",
    entity: "br",
    entityChangeable: true,
    amount: "$48,393",
    items: [
      { id: "ps25-eap", label: "PS25-EAP · 2.51ct Oval D VVS2", sub: "GIA · -28% Rap · $19,300/ct" },
    ],
    actions: [
      { label: "Review in form", variant: "primary" },
      { label: "Accept & send to Tatiana", variant: "secondary" },
      { label: "Reject", variant: "secondary" },
    ],
    confidence: 0.88,
  };
}

/* ─── Phase D — real data queries ───
   Dispatch the ask to a real-data computation based on keywords.
   Each builder reads local mock data and returns a markdown answer. */

function fmtEur(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${formatNumber(n / 1_000_000, { decimals: 1 })} M €`;
  if (Math.abs(n) >= 1_000) return `${formatNumber(Math.round(n / 1_000))} K €`;
  return formatMoney(Math.round(n), "EUR", { decimals: 0 });
}

function buildCashAnswer(): Proposal {
  /* Compute real totals per entity from live mock data. */
  const entities: EntityId[] = ["br", "oj", "gd"];
  const perEntity = entities.map((e) => {
    const accts = bankAccountsForEntity(e);
    /* Normalize to EUR — USD bank accounts convert at 0.92. Good enough for mock. */
    const bankEur = accts.reduce(
      (s, a) => s + (a.currency === "USD" ? a.balance * 0.92 : a.balance),
      0,
    );
    return { e, bankEur };
  });
  const totalBank = perEntity.reduce((s, x) => s + x.bankEur, 0);
  const safe = cashBoxes.reduce((s, c) => s + c.balance, 0);
  const crypto = cryptoWallets.reduce((s, w) => s + w.balance * 0.92, 0); // USDT→EUR
  const liquid = totalBank + safe + crypto;

  const lines = perEntity
    .map(({ e, bankEur }) => `  · ${e.toUpperCase()} ${fmtEur(bankEur)}`)
    .join("\n");

  /* Flag entities below a rough floor (150K) as a warning. */
  const low = perEntity.filter((p) => p.bankEur < 150_000);
  const warn =
    low.length > 0
      ? `\n\n⚠️ ${low.map((l) => l.e.toUpperCase()).join(", ")} below €150K safety floor.`
      : "";

  return {
    kind: "answer",
    title: "Group cash position",
    body:
      `**Bank (all entities):** ${fmtEur(totalBank)}\n${lines}\n\n` +
      `**Safe + cash boxes:** ${fmtEur(safe)}\n` +
      `**Crypto (≈€):** ${fmtEur(crypto)}\n\n` +
      `**Total liquid:** ${fmtEur(liquid)}${warn}`,
    actions: [
      { label: "Open BR bank ledger →", variant: "secondary", onClick: undefined },
      { label: "Open OJ bank ledger →", variant: "secondary", onClick: undefined },
    ],
  };
}

function buildArAnswer(): Proposal {
  const totalOpen = totalOpenAR("all");
  const totalOverdue = totalOverdueAR("all");
  const totalAp = totalOpenAP("all");
  const overduePct = totalOpen > 0 ? Math.round((totalOverdue / totalOpen) * 100) : 0;
  return {
    kind: "answer",
    title: "Receivables",
    body:
      `**Open AR:** ${fmtEur(totalOpen)}\n` +
      `**Overdue AR (>0d):** ${fmtEur(totalOverdue)}  (${overduePct}% of open)\n\n` +
      `**Open AP:** ${fmtEur(totalAp)}`,
    actions: [
      { label: "Open Documents →", variant: "secondary", onClick: undefined },
    ],
  };
}

function buildStockAnswer(): Proposal {
  type StoneR = { id?: string; sc?: string; ct?: number; total?: number };
  /* "SampleTradingCo stock" answer — scope to BR so SampleJewelryCo stones don't
     inflate the count / carats / value. */
  const stones = stonesForEntity(stonesData, "br") as StoneR[];
  const total = stones.length;
  const avail = stones.filter((s) => (s.sc ?? "").startsWith("AVL")).length;
  const held = stones.filter((s) => (s.sc ?? "").startsWith("HLD")).length;
  const sold = stones.filter((s) => (s.sc ?? "").startsWith("SLD")).length;
  const totalCt = stones.reduce((s, st) => s + (st.ct ?? 0), 0);
  const totalVal = stones.reduce((s, st) => s + (st.total ?? 0), 0);
  return {
    kind: "answer",
    title: "SampleTradingCo stock",
    body:
      `**${total} stones** · ${totalCt.toFixed(2).replace(".", ",")}ct · book value ≈ $${(totalVal / 1000).toFixed(0)}K\n\n` +
      `· Available: ${avail}\n· Held / memo: ${held}\n· Sold: ${sold}`,
    actions: [
      { label: "Open Singles →", variant: "secondary", onClick: undefined },
    ],
  };
}

function buildAlertsAnswer(): Proposal {
  const cockpitAlerts = getCockpitAlerts();
  const n = cockpitAlerts.length;
  if (n === 0) {
    return {
      kind: "answer",
      body: "No critical alerts across the group. ✓",
      actions: [],
    };
  }
  const list = cockpitAlerts
    .slice(0, 5)
    .map((a) => `· ${a.title}`)
    .join("\n");
  return {
    kind: "answer",
    title: `${n} critical alert${n === 1 ? "" : "s"}`,
    body: list,
    actions: [
      { label: "Open Cockpit →", variant: "secondary", onClick: undefined },
    ],
  };
}

/* Dispatch based on keyword hints in the user's question. */
function buildAskResponse(text: string): Proposal {
  const t = text.toLowerCase();
  if (/\b(cash|liquid|floor|bank)\b/.test(t)) return buildCashAnswer();
  if (/\b(ar|receivable|overdue|ap|payable)\b/.test(t)) return buildArAnswer();
  if (/\b(stock|inventory|stones?|diamonds?)\b/.test(t)) return buildStockAnswer();
  if (/\b(alert|critical|urgent|flag)/.test(t)) return buildAlertsAnswer();
  /* Fallback — show the cash snapshot as the default "status" view. */
  return buildCashAnswer();
}

/* Suppress unused import warnings — these are reserved for Phase C
   data mutations (actual document + stone inserts). */
void fmtAcct;
void fmtAcctK;
void bankAccounts;
void bankTxnsForEntity;
void documentsData;

function buildClarifyResponse(): Proposal {
  return {
    kind: "clarify",
    title: "Which Tatiana?",
    body: "Two contacts match. Which one?",
    actions: [
      { label: "Tatiana Volkov (BR · VIP · 28 deals)", clarifyValue: "volkov" },
      { label: "Tatiana Volkova (OJ · 3 deals)", clarifyValue: "volkova" },
    ],
  };
}

/* ─── Main mock responder ─── */

export type MockChatContext = {
  activeScreen: string;
  activeEntity: EntityId;
};

/** Given a user message, return a canned AI response. Phase A only.
 *  Phase G will replace this with real LLM streaming. */
export function mockChatRespond(
  userMessage: ChatMessage,
  ctx: MockChatContext,
): ChatMessage {
  const text = userMessage.text.trim();
  const files = userMessage.files ?? [];

  let proposal: Proposal;
  let aiText: string;

  if (looksLikeCertDrop(text, files)) {
    proposal = buildCertDropResponse(ctx.activeScreen);
    aiText = `Scanned ${files.length} cert${files.length === 1 ? "" : "s"}. Here's what I'd create:`;
  } else if (looksAmbiguous(text)) {
    proposal = buildClarifyResponse();
    aiText = "Quick question before I proceed:";
  } else if (looksLikeCreateCommand(text)) {
    proposal = buildProFormaResponse(ctx.activeScreen);
    aiText = "Here's the draft:";
  } else if (looksLikeAskQuery(text)) {
    proposal = buildAskResponse(text);
    aiText = "";
  } else {
    /* Generic fallback — nudge the user toward a supported mode. */
    proposal = {
      kind: "answer",
      body:
        "I can help with:\n\n" +
        "• **Drop cert PDFs** → I'll draft a purchase invoice\n" +
        "• **/create proforma for [contact] for [stone]** → I'll draft the document\n" +
        "• **Ask a question** → e.g. \"how much cash is floored\", \"total overdue AR\"\n\n" +
        "(Or keep typing naturally — I'll do my best.)",
      actions: [],
    };
    aiText = "Here's what I can do right now:";
  }

  return {
    id: uid("ai"),
    role: "ai",
    text: aiText,
    proposal,
    createdAt: new Date().toISOString(),
  };
}

/** Mocked transcription result for Phase A voice stub.
 *  Phase F replaces with real Whisper response. */
export function mockTranscribe(durationSec: number): string {
  if (durationSec < 2) return "[recording too short]";
  return "bought these from Patel for forty-two thousand euros at minus twenty-seven percent";
}
