/* ═══ ordersInboxStub — mock AI watcher emitting Orders proposals ═══
   Per src/docs/briefs/flow-pipeline.md §13.

   For Ife's integration: replace this file with a real backend-driven
   watcher (WhatsApp + email parsing + LLM mazal classifier). Until then,
   this stub:

     1. On first call (bootstrap): emits the AI-proposed items already
        seeded in order-items.ts fixtures (MV26-0001, MV26-0006).
     2. On `generateProposal(entity)`: returns ONE canned proposal
        appropriate to the entity with a randomized confidence 60-95%.
     3. On `tick()`: emits a random new proposal (60% chance) every call.
        Used by the Settings AI toggle to "run demo" mode.

   NO code in production components should import this directly — they
   import the flowStore, which in Phase I hooks this stub via `start`.
*/

import type { CreateItemParams } from "@/logic/stores/ordersStore";
import type { DocEntity } from "@/data/documents";
import type { OrderCreatedBy, OrderIdentityKind, OrderAiSource } from "@/data/order-items";

/* ─── Canned proposal pool (real trade data) ─── */

type Template = {
  entity: DocEntity;
  direction: "in" | "out";
  kind: OrderIdentityKind;
  counterpartyName: string;
  description: string;
  shape?: string;
  caratWeight?: number;
  color?: string;
  clarity?: string;
  lab?: string;
  reportNo?: string;
  price?: number;
  currency?: "EUR" | "USD" | "GBP" | "AED";
  snippet: string;
  chatName: string;
  createdBy: OrderCreatedBy;
  patternId: string;
};

const TEMPLATES: Template[] = [
  {
    entity: "br", direction: "in", kind: "single",
    counterpartyName: "Volkov Diamonds",
    description: "Round Brilliant 1,52 ct F VVS2 — offered by Volkov",
    shape: "RBC", caratWeight: 1.52, color: "F", clarity: "VVS2",
    lab: "GIA", reportNo: "1174829503",
    price: 18240, currency: "USD",
    snippet: "Boaz has a 1.52 F VVS2 round, GIA, $12k/ct firm. Interested?",
    chatName: "Volkov Diamonds — Boaz", createdBy: "ai-whatsapp", patternId: "new-announcement",
  },
  {
    entity: "br", direction: "in", kind: "single",
    counterpartyName: "Mumbai Gems Ltd",
    description: "Pear 5,03 ct K SI2 bluff — Mumbai Gems",
    shape: "PS", caratWeight: 5.03, color: "K", clarity: "SI2",
    lab: "HRD", reportNo: "220000053786",
    price: 10060, currency: "USD",
    snippet: "5.03 K SI2 pear, HRD cert, around $2k/ct for quick sale",
    chatName: "Mumbai Gems — Kiran", createdBy: "ai-whatsapp", patternId: "new-announcement",
  },
  {
    entity: "br", direction: "in", kind: "parcel",
    counterpartyName: "Surat Direct",
    description: "Stars +7 BR FGHI SI · ~18 ct / 1500 pcs",
    shape: "BR",
    price: 3780, currency: "USD",
    snippet: "Have a stars +7 parcel for you, 18 carat range, $210/ct",
    chatName: "Surat Direct — Dilip", createdBy: "ai-whatsapp", patternId: "new-announcement",
  },
  {
    entity: "br", direction: "in", kind: "lab-single",
    counterpartyName: "Lumière Labs SAS (Marseille)",
    description: "Oval 3,01 ct F VVS1 lab-grown — Lumière",
    shape: "OV", caratWeight: 3.01, color: "F", clarity: "VVS1",
    lab: "IGI", reportNo: "LG554192083",
    price: 1805, currency: "USD",
    snippet: "New CVD oval just back from IGI, 3.01 F VVS1 EX polish, $600/ct",
    chatName: "Lumière Labs — Pierre", createdBy: "ai-whatsapp", patternId: "new-announcement",
  },
  {
    entity: "br", direction: "in", kind: "lab-parcel",
    counterpartyName: "CVD Diamond Corp (Surat)",
    description: "Melee +11 D-F VS1 · ~30 ct / 1600 pcs · lab-grown",
    shape: "BR",
    price: 9600, currency: "USD",
    snippet: "30ct CVD melee +11 DEF VS1, $320/ct for full parcel",
    chatName: "CVD Diamond — Raj", createdBy: "ai-email", patternId: "new-announcement",
  },
  {
    entity: "br", direction: "out", kind: "single",
    counterpartyName: "Schiffer & Co.",
    description: "Round 2,01 ct D VS1 — offered to Schiffer",
    shape: "RBC", caratWeight: 2.01, color: "D", clarity: "VS1",
    lab: "GIA", reportNo: "2231847652",
    price: 24120, currency: "USD",
    snippet: "Schiffer asked for price on the 2.01 D VS1 — quoted $12k/ct",
    chatName: "Schiffer & Co. — Yaniv", createdBy: "ai-whatsapp", patternId: "new-announcement",
  },
  {
    entity: "oj", direction: "out", kind: "jewel",
    counterpartyName: "Ferrari Group (Milan)",
    description: "Art Deco Emerald Ring — client interest Milan",
    price: 4800, currency: "EUR",
    snippet: "Ferrari's boutique wants to see the emerald ring for a client",
    chatName: "Ferrari Group — Laurent", createdBy: "ai-whatsapp", patternId: "new-announcement",
  },
  {
    entity: "oj", direction: "in", kind: "mounting",
    counterpartyName: "Stuller",
    description: "Bezel Round 18Y × 10 — Stuller restock PI",
    price: 950, currency: "EUR",
    snippet: "PI attached — 10 bezel heads 0.80-1.00ct, invoice €950",
    chatName: "redacted@example.invalid", createdBy: "ai-email", patternId: "doc-attach",
  },
  {
    entity: "gd", direction: "in", kind: "single",
    counterpartyName: "Bhatt Diamond Ind.",
    description: "Oval 2,41 ct G VS1 — Paris counter request",
    shape: "OV", caratWeight: 2.41, color: "G", clarity: "VS1",
    lab: "GIA", reportNo: "3884923",
    price: 26800, currency: "EUR",
    snippet: "Bhatt can ship 2.41 G VS1 oval directly to Paris, €11k/ct",
    chatName: "Bhatt Diamond — Harsh", createdBy: "ai-whatsapp", patternId: "new-announcement",
  },
  {
    entity: "gd", direction: "out", kind: "jewel",
    counterpartyName: "Malca-Amit courier",
    description: "Diamond Studs pickup for Paris VIP client",
    price: 3400, currency: "EUR",
    snippet: "Malca confirmed pickup Friday for the diamond studs order",
    chatName: "Malca-Amit Paris", createdBy: "ai-email", patternId: "shipment-mention",
  },
];

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function randomConfidence(): number {
  /* Biased toward 70-90% since most AI suggestions are reasonable but not certain */
  const r = Math.random();
  if (r < 0.15) return 60 + Math.floor(Math.random() * 10);  // 60-69 (low)
  if (r < 0.75) return 70 + Math.floor(Math.random() * 20);  // 70-89 (mid)
  return 90 + Math.floor(Math.random() * 6);                 // 90-95 (high)
}

export function generateProposal(entity?: DocEntity): CreateItemParams {
  const pool = entity ? TEMPLATES.filter((t) => t.entity === entity) : TEMPLATES;
  const chosen = pool.length > 0 ? pickRandom(pool) : pickRandom(TEMPLATES);
  const confidence = randomConfidence();
  const aiSource: OrderAiSource = {
    messageId: `${chosen.createdBy === "ai-whatsapp" ? "wa" : "em"}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    snippet: chosen.snippet,
    confidence,
    patternId: chosen.patternId,
    chatName: chosen.chatName,
    chatTimestamp: new Date().toISOString(),
  };
  return {
    entity: chosen.entity,
    direction: chosen.direction,
    kind: chosen.kind,
    counterpartyName: chosen.counterpartyName,
    description: chosen.description,
    stage: 0,
    createdBy: chosen.createdBy,
    aiProposed: true,
    aiSource,
    shape: chosen.shape,
    caratWeight: chosen.caratWeight,
    color: chosen.color,
    clarity: chosen.clarity,
    lab: chosen.lab,
    reportNo: chosen.reportNo,
    price: chosen.price,
    currency: chosen.currency,
  };
}

/* ─── Periodic emitter — turnable on/off from Settings ─── */

export type StubHandle = { stop: () => void };

export function startPeriodicEmitter(
  onProposal: (params: CreateItemParams) => void,
  intervalMs: number = 45000,
): StubHandle {
  const tick = () => {
    /* 50% chance per tick so inbox doesn't overflow instantly */
    if (Math.random() < 0.5) {
      onProposal(generateProposal());
    }
  };
  const id = setInterval(tick, intervalMs);
  return { stop: () => clearInterval(id) };
}
