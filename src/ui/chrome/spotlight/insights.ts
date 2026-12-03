/* ═══ Spotlight — PART 1: screen insights (from old PulseDetail) ═══
   The per-screen insight engine: ~30 insightsX() builders + the
   computeInsights() dispatch that routes a nav id to the right builder.
   PURE (zero React hooks) — extracted verbatim from Spotlight.tsx
   2026-06-17 (arch-spotlight-split) so the margin/insight business rules
   can be unit-tested at a boundary instead of by mounting the modal.

   Only computeInsights is exported; every insightsX() builder + the
   fmt* / daysAgo / deriveAcctEntity helpers stay module-private. The two
   live inputs (contactsData, workOrders) are threaded in as params — the
   rest close over the @/data/* singletons + readLocaleFromStorage(), so
   tests inject a data + locale snapshot for determinism. */

import { formatCarat, formatNumber, readLocaleFromStorage } from "@/lib/format";
import { DEFAULT_BOOKS_TAB } from "@/ui/accounting/booksRegistry";

/* ── Data imports ── */
import { stonesData, stonesForEntity } from "@/data/stones";
import { parcelsData, parcelsForEntity } from "@/data/parcels";
import { cardSlack } from "@/logic/stores/productionStore";
import { jewelsStock } from "@/data/jewels-stock";
import { documentsData } from "@/data/documents";
import { appts } from "@/data/appointments";
import { tickets } from "@/data/tickets";
import { getFindings } from "@/data/findings";
import { metalsAlloys } from "@/data/metals";
import { computeAlloyState } from "@/data/metal-transactions";
import { mergedMetalTxns } from "@/data/metal-ledger-live";
import { getMountings } from "@/data/mountings";
import { getCockpitAlerts } from "@/ui/chrome/signals-compute";
import { teamTargets, teamMembers } from "@/data/team";
import {
  fmtAcctK,
  bankAccountsForEntity, countUnmatchedBankTxns, countExceptionBankTxns,
  cashBoxesForEntity, cashTxnsForEntity,
  cryptoWalletsForEntity,
  journalEntriesForEntity,
  type AcctEntity,
} from "@/data/accounting";
import { STOREFRONTS, storefrontListings } from "@/data/collections";
import type {
  TicketLite, StoneLite, ParcelLite, WorkOrderLite, ContactLite,
  FindingLite, MetalLite, MountingLite, JewelLite, DocLite, ApptLite,
  TeamTargetLite, TeamMemberLite,
  InsightGroup, InsightData,
} from "./types";

/* InsightItem is re-exported for the component's `accent()` helper but is
   not referenced in this module's own body, so it's not in the import
   above (avoids an unused-import). The re-export is independent. */
export type { InsightData, InsightItem, InsightGroup } from "./types";

function daysAgo(dateStr: string): number {
  if (!dateStr) return 0;
  const parts = dateStr.split(".");
  if (parts.length !== 3) return 0;
  const [d, m, y] = parts.map(Number);
  const year = y < 100 ? 2000 + y : y;
  const dt = new Date(year, m - 1, d);
  return Math.floor((Date.now() - dt.getTime()) / 86400000);
}

const fmtCt = (n: number): string => formatCarat(n, { unit: false, decimals: 2, locale: readLocaleFromStorage() });
const fmtK = (n: number): string => {
  const loc = readLocaleFromStorage();
  if (n >= 1_000_000) return `${formatNumber(n / 1_000_000, { decimals: 1, locale: loc })}M`;
  if (n >= 1_000) return `${formatNumber(Math.round(n / 1_000), { locale: loc })}K`;
  return formatNumber(Math.round(n), { locale: loc });
};
/* Money-aware K/M shorthand that positions the currency symbol per the
   operator's locale: US = "$479K" (before, no space), EU = "479K €"
   (after, with space). Never hardcode the symbol before the number. */
const fmtKMoney = (n: number, currency: "EUR" | "USD"): string => {
  const cfg = readLocaleFromStorage();
  const symAfter = cfg.preset === "european" || (cfg.preset === "custom" && cfg.custom?.currencyPosition === "after");
  const sym = currency === "USD" ? "$" : "€";
  const num = fmtK(n);
  return symAfter ? `${num} ${sym}` : `${sym}${num}`;
};

/* InsightItem / InsightGroup / InsightData now live in ./types (imported
   above + re-exported) so the React component can type its `accent()`
   helper against the same shape. */

/* ── Per-screen insight builders ── */

function insightsInbox(): InsightData {
  const all = (tickets as TicketLite[]).filter((t) => t.stage === "new");
  const urgent = all.filter((t) => t.block || t.hasSugg);
  const rest = all.filter((t) => !t.block && !t.hasSugg);
  const groups: InsightGroup[] = [];
  if (urgent.length > 0) {
    groups.push({
      title: "Needs attention",
      items: urgent.map((t) => ({
        label: `${t.from} — ${t.title}`,
        sub: t.block ? t.block.label : t.hasSugg ? `AI matched stone · ${t.margin} margin` : undefined,
        time: t.time,
        tone: t.block ? "red" as const : "blue" as const,
        navId: "inbox",
      })),
    });
  }
  if (rest.length > 0) {
    groups.push({
      title: "Incoming",
      items: rest.map((t) => ({
        label: `${t.from} — ${t.title}`,
        sub: `${t.ch}${t.value ? " · " + t.value : ""}`,
        time: t.time,
        tone: "gray" as const,
        navId: "inbox",
      })),
    });
  }
  return {
    groups,
    actions: all.length > 0 ? [{ label: `View unread (${all.length})`, navId: "inbox", filter: "unread" }] : [],
  };
}

function insightsPipeline(): InsightData {
  const stuck = (tickets as TicketLite[]).filter((t) => t.block);
  const inProd = (tickets as TicketLite[]).filter((t) => t.stage === "production");
  const ready = (tickets as TicketLite[]).filter((t) => t.stage === "ready");
  const groups: InsightGroup[] = [];
  if (stuck.length > 0) {
    groups.push({
      title: "Blocked",
      items: stuck.map((t) => ({
        label: `${t.from} — ${t.title}`,
        sub: t.block?.label,
        time: t.time,
        tone: (t.block?.color === "red" ? "red" : "orange") as "red" | "orange",
        navId: "sf-pipe",
      })),
    });
  }
  if (inProd.length > 0) {
    groups.push({
      title: "In production",
      items: inProd.map((t) => ({
        label: `${t.from} — ${t.title}`,
        sub: t.wo ? `${t.wo.step} · ${t.wo.who}` : t.atelier,
        time: t.time,
        tone: "blue" as const,
        navId: "sf-pipe",
      })),
    });
  }
  if (ready.length > 0) {
    groups.push({
      title: "Ready to ship",
      items: ready.map((t) => ({
        label: `${t.from} — ${t.title}`,
        sub: t.value,
        time: t.time,
        tone: "green" as const,
        navId: "sf-pipe",
      })),
    });
  }
  return {
    groups,
    actions: stuck.length > 0 ? [{ label: "View blocked", navId: "sf-pipe", filter: "stuck" }] : [],
  };
}

function insightsSingles(): InsightData {
  /* BR Singles peek — scope to BR so SampleJewelryCo stones don't inflate it. */
  const stones = stonesForEntity(stonesData, "br") as StoneLite[];
  const avail = stones.filter((s) => (s.sc as string).startsWith("AVL"));
  const aging = avail
    .map((s) => ({ s, age: daysAgo(s.purch?.date ?? "") }))
    .filter((x) => x.age > 60)
    .sort((a, b) => b.age - a.age);
  const totalVal = stones.reduce((sum: number, s) => sum + ((s.total as number) || 0), 0);
  const groups: InsightGroup[] = [];
  if (aging.length > 0) {
    groups.push({
      title: `Aging 60d+ (${aging.length})`,
      items: aging.slice(0, 4).map(({ s, age }) => ({
        label: `${s.id} · ${fmtCt(s.ct)}ct ${s.shape} ${s.color}`,
        sub: `${s.loc} ${s.flg} · ${s.sc}`,
        time: `${age}d`,
        tone: age > 90 ? "red" as const : "orange" as const,
        navId: "br-d-s",
      })),
    });
  }
  groups.push({
    title: "Overview",
    items: [
      { label: `${avail.length} available · ${stones.filter((s) => (s.sc as string).startsWith("HLD")).length} held · ${stones.filter((s) => (s.sc as string).startsWith("SLD")).length} sold`, tone: "gray" as const },
      { label: `${fmtKMoney(totalVal, "USD")} book value · ${stones.length} total`, tone: "gray" as const },
    ],
  });
  return { groups };
}

function insightsProduction(jobs: WorkOrderLite[]): InsightData {
  const late = jobs.filter((j) => cardSlack(j) === "red");
  const atRisk = jobs.filter((j) => cardSlack(j) === "amber");
  const groups: InsightGroup[] = [];
  if (late.length > 0) {
    groups.push({
      title: `Late (${late.length})`,
      items: late.map((j) => ({
        label: `${j.id} · ${j.product}`,
        sub: `${j.opLabel} · ${j.assigneeFull} · ${j.client}`,
        tone: "red" as const,
        navId: "oj-prd",
      })),
    });
  }
  if (atRisk.length > 0) {
    groups.push({
      title: `At risk (${atRisk.length})`,
      items: atRisk.map((j) => ({
        label: `${j.id} · ${j.product}`,
        sub: `due ${j.dueAt ?? "—"} · ${j.assigneeFull}`,
        tone: "orange" as const,
        navId: "oj-prd",
      })),
    });
  }
  /* Worker load */
  const load: Record<string, number> = {};
  for (const j of jobs) load[j.assigneeFull] = (load[j.assigneeFull] || 0) + 1;
  groups.push({
    title: "Workload",
    items: Object.entries(load)
      .sort(([, a], [, b]) => b - a)
      .map(([name, n]) => ({
        label: `${name}: ${n} WO${n > 1 ? "s" : ""}`,
        tone: n >= 3 ? "orange" as const : "green" as const,
      })),
  });
  return {
    groups,
    actions: late.length > 0 ? [{ label: "View late", navId: "oj-prd", filter: "late" }] : [],
  };
}

function insightsCockpit(): InsightData {
  return {
    groups: [{
      title: "Alerts",
      items: getCockpitAlerts().map((a) => ({
        label: a.title,
        sub: a.body.length > 80 ? a.body.slice(0, 80) + "..." : a.body,
        tone: a.tone === "red" ? "red" as const : "orange" as const,
      })),
    }],
    actions: [{ label: "Open Cockpit", navId: "cockpit", filter: "alerts" }],
  };
}

function insightsAppointments(): InsightData {
  const list = appts as ApptLite[];
  return {
    groups: [{
      title: `Today (${list.length})`,
      items: list.map((a) => ({
        label: `${a.t} · ${a.contact}`,
        sub: `${a.dur} · ${a.c}${a.linkedDeal ? " · " + a.linkedDeal : ""}`,
        tone: "gray" as const,
        navId: "appointments",
      })),
    }],
  };
}

function insightsContacts(contactsData: ReadonlyArray<unknown>): InsightData {
  const all = contactsData as ContactLite[];
  const alerts = all.filter((c) => c.alert);
  const vips = all.filter((c) => c.vip);
  const groups: InsightGroup[] = [];
  if (alerts.length > 0) {
    groups.push({
      title: "Alerts",
      items: alerts.map((c) => ({
        label: c.name,
        sub: c.alert ?? undefined,
        tone: c.status === "red" ? "red" as const : "orange" as const,
        navId: "contacts",
      })),
    });
  }
  groups.push({
    title: "Overview",
    items: [
      { label: `${all.length} contacts · ${vips.length} VIP · ${all.filter((c) => c.kyc === "L2").length} KYC verified`, tone: "gray" as const },
    ],
  });
  return { groups };
}

function insightsFindings(): InsightData {
  const items = getFindings() as FindingLite[];
  const critical = items.filter((f) => (f.qty as number) <= (f.reorder as number) * 0.5);
  const groups: InsightGroup[] = [];
  if (critical.length > 0) {
    groups.push({
      title: `Critical (${critical.length})`,
      items: critical.map((f) => ({
        label: `${f.name} — ${f.qty}/${f.reorder} ${f.unit}`,
        sub: `${f.cat} · ${f.supplier}`,
        tone: "red" as const,
        navId: "oj-fnd",
        filter: "critical",
      })),
    });
  }
  groups.push({
    title: "Overview",
    items: [{ label: `${items.length} items · ${items.length - critical.length} OK`, tone: "gray" as const }],
  });
  return {
    groups,
    actions: critical.length > 0 ? [{ label: "View critical", navId: "oj-fnd", filter: "critical" }] : [],
  };
}

function insightsMetals(): InsightData {
  const alloys = metalsAlloys as MetalLite[];
  // Canonical stock rule: an alloy is low/critical against ITS OWN reorder line
  // (same stockStatus the Metals screen + OJ dashboard use), not a flat 20g.
  const low = alloys.filter((a) => {
    const st = computeAlloyState(a.id, mergedMetalTxns(), a.priceG);
    return a.reorder > 0 && st.availableG <= a.reorder;
  });
  const groups: InsightGroup[] = [];
  if (low.length > 0) {
    groups.push({
      title: "Low available",
      items: low.map((a) => {
        const st = computeAlloyState(a.id, mergedMetalTxns(), a.priceG);
        return {
          label: `${a.name} — ${formatNumber(st.availableG, { decimals: 1, locale: readLocaleFromStorage() })}g free`,
          sub: `${formatNumber(st.stockG, { maxDecimals: 2, locale: readLocaleFromStorage() })}g stock · ${formatNumber(st.allocatedG, { maxDecimals: 2, locale: readLocaleFromStorage() })}g allocated`,
          tone: "red" as const,
        };
      }),
    });
  }
  const totalVal = alloys.reduce((s: number, a) => s + (a.priceG as number) * computeAlloyState(a.id, mergedMetalTxns(), a.priceG).stockG, 0);
  groups.push({
    title: "Overview",
    items: [{ label: `${alloys.length} alloys · ${fmtKMoney(totalVal, "EUR")} stock value`, tone: "gray" as const }],
  });
  return { groups };
}

function insightsOpportunities(): InsightData {
  /* Outreach 2.0 (2026-07-08): the Push send-list is gone — Outreach IS
     the Trade board. The old "pending matches" read a retired store that
     was permanently empty; the board derives its own live signals
     (waiting-on-reply chip, confirm queue) from the offer ledger, which
     this synchronous seed-side helper can't reach. Point, don't fake. */
  return {
    groups: [{
      title: "Trade board",
      items: [{
        label: "Every offer, tracked — with the chase list",
        sub: "Waiting-on-reply + confirm queue live on the board itself",
        tone: "gray" as const,
        navId: "sf-opps",
      }],
    }],
    actions: [{ label: "Open the Trade board", navId: "sf-opps" }],
  };
}

function insightsSalesDash(): InsightData {
  const targets = teamTargets as TeamTargetLite[];
  const atRisk = (teamMembers as TeamMemberLite[]).filter((m) => (m.targetPct as number) < 80);
  const groups: InsightGroup[] = [];
  if (targets.length > 0) {
    groups.push({
      title: "Targets",
      items: targets.map((t) => {
        const pct = Math.round((t.current / t.target) * 100);
        return {
          label: `${t.label}: ${formatNumber(pct, { maxDecimals: 2, locale: readLocaleFromStorage() })}%`,
          sub: `${fmtKMoney(t.current, "EUR")} / ${fmtKMoney(t.target, "EUR")}`,
          tone: pct >= 90 ? "green" as const : pct >= 70 ? "orange" as const : "red" as const,
        };
      }),
    });
  }
  if (atRisk.length > 0) {
    groups.push({
      title: "At risk",
      items: atRisk.map((m) => ({
        label: `${m.name} — ${formatNumber(m.targetPct, { maxDecimals: 2, locale: readLocaleFromStorage() })}%`,
        sub: m.role,
        tone: "orange" as const,
      })),
    });
  }
  return { groups };
}

function insightsBrDash(): InsightData {
  /* SampleTradingCo dashboard insight — BR stock only. */
  const stones = stonesForEntity(stonesData, "br") as StoneLite[];
  const totalVal = stones.reduce((s: number, st) => s + ((st.total as number) || 0), 0);
  return {
    groups: [{
      title: "SampleTradingCo",
      items: [
        { label: `${stones.length} stones · ${fmtKMoney(totalVal, "USD")} book`, tone: "blue" as const },
        { label: `${stones.filter((s) => (s.sc as string).startsWith("AVL")).length} available · ${stones.filter((s) => s.sc === "HLD-CO").length} on memo · ${stones.filter((s) => (s.sc as string).startsWith("SLD")).length} sold`, tone: "gray" as const },
      ],
    }],
    actions: [
      { label: "Singles", navId: "br-d-s" },
      { label: "Parcels", navId: "br-d-p" },
    ],
  };
}

function insightsDocuments(active: string): InsightData {
  const entity = active === "br-docs" ? "br" : active === "oj-docs" ? "oj" : "gd";
  const docs = (documentsData as DocLite[]).filter((d) => d.entity === entity && d.group !== "shipping");
  const overdue = docs.filter((d) => d.status === "Overdue");
  const pending = docs.filter((d) => /pending/i.test(d.status as string));
  const groups: InsightGroup[] = [];
  if (overdue.length > 0) {
    groups.push({
      title: "Overdue",
      items: overdue.map((d) => ({
        label: `${d.doc} · ${d.subtype}`,
        sub: `${d.contact || "—"} · ${d.status}`,
        tone: "red" as const,
        navId: active, filter: "overdue",
      })),
    });
  }
  if (pending.length > 0) {
    groups.push({
      title: "Pending",
      items: pending.map((d) => ({
        label: `${d.doc} · ${d.subtype}`,
        sub: `${d.contact || "—"} · ${d.status}`,
        tone: "orange" as const,
        navId: active,
      })),
    });
  }
  groups.push({
    title: "Summary",
    items: [{ label: `${docs.length} documents · ${overdue.length} overdue · ${pending.length} pending`, tone: "gray" as const }],
  });
  return { groups };
}

function insightsJewelsStock(): InsightData {
  const items = jewelsStock as JewelLite[];
  return {
    groups: [{
      title: "Inventory",
      items: items.slice(0, 5).map((j) => ({
        label: j.product || j.id,
        sub: `${j.cat} · ${j.metal} · ${j.status}`,
        tone: j.status === "In Stock" ? "green" as const : j.status === "Reserved" ? "orange" as const : "gray" as const,
        navId: "oj-jew",
      })),
    }],
  };
}

function insightsParcels(): InsightData {
  /* BR Parcels peek — scope to BR so SampleJewelryCo parcels don't inflate it. */
  const parcels = parcelsForEntity(parcelsData, "br") as ParcelLite[];
  const totalCt = parcels.reduce((s: number, p) => s + (p.ct as number), 0);
  return {
    groups: [{
      title: "Parcels",
      items: parcels.slice(0, 4).map((p) => ({
        label: `${p.id} · ${fmtCt(p.ct)}ct ${p.shape} ${p.qlty}`,
        sub: `${p.color} ${p.clarity} · ${p.status}`,
        tone: p.status === "ON MEMO" ? "orange" as const : "green" as const,
        navId: "br-d-p",
      })),
    }, {
      title: "Summary",
      items: [{ label: `${parcels.length} parcels · ${fmtCt(totalCt)}ct total`, tone: "gray" as const }],
    }],
  };
}

function insightsMountings(): InsightData {
  const items = getMountings() as MountingLite[];
  const low = items.filter((m) => (m.qty as number) <= 3);
  const groups: InsightGroup[] = [];
  if (low.length > 0) {
    groups.push({
      title: `Low stock (${low.length})`,
      items: low.map((m) => ({
        label: `${m.style} · ${m.type}`,
        sub: `${m.qty} in stock · ${m.metal}`,
        tone: "orange" as const,
        navId: "oj-mnt",
      })),
    });
  }
  groups.push({
    title: "Overview",
    items: [{ label: `${items.length} mountings · ${items.length - low.length} OK`, tone: "gray" as const }],
  });
  return { groups };
}

function insightsMaterials(): InsightData {
  return {
    groups: [{
      title: "Rate catalog",
      items: [
        { label: "7 categories · per-weight, per-piece, per-stone, tools, labor, optional", tone: "gray" as const },
        { label: "Prices synced with live metal spot", tone: "green" as const },
      ],
    }],
  };
}

function insightsOjDash(jobs: WorkOrderLite[]): InsightData {
  const late = jobs.filter((j) => cardSlack(j) === "red");
  const atRisk = jobs.filter((j) => cardSlack(j) === "amber");
  const items = jewelsStock as JewelLite[];
  const groups: InsightGroup[] = [];
  if (late.length > 0 || atRisk.length > 0) {
    groups.push({
      title: "Production status",
      items: [
        ...(late.length > 0 ? [{ label: `${late.length} late WO${late.length > 1 ? "s" : ""}`, tone: "red" as const, navId: "oj-prd", filter: "late" }] : []),
        ...(atRisk.length > 0 ? [{ label: `${atRisk.length} at risk`, tone: "orange" as const, navId: "oj-prd" }] : []),
        { label: `${jobs.length} total active`, tone: "gray" as const },
      ],
    });
  }
  groups.push({
    title: "Inventory",
    items: [
      { label: `${items.length} pieces in stock`, tone: "blue" as const, navId: "oj-jew" },
      { label: `${(getFindings() as FindingLite[]).filter((f) => (f.qty as number) <= (f.reorder as number) * 0.5).length} findings critical`, tone: "red" as const, navId: "oj-fnd", filter: "critical" },
    ],
  });
  return {
    groups,
    actions: late.length > 0 ? [{ label: "View late", navId: "oj-prd", filter: "late" }] : [],
  };
}

function insightsGdDash(): InsightData {
  return {
    groups: [{
      title: "SampleRetailCo",
      items: [
        { label: "18 items in Paris · 42 K € book value", tone: "blue" as const, navId: "gd-inv" },
        { label: "6 K € MTD vs 8 K € target · 75%", tone: "orange" as const },
        { label: "Laurent last restock request 2h ago", tone: "gray" as const },
      ],
    }],
    actions: [
      { label: "View inventory", navId: "gd-inv" },
    ],
  };
}

function insightsGdInv(): InsightData {
  return {
    groups: [{
      title: "Paris inventory",
      items: [
        { label: "5 BR diamonds + 13 OJ jewels", tone: "blue" as const },
        { label: "Location-filtered view — sales post to owning entity", tone: "gray" as const },
      ],
    }],
  };
}

function insightsCatalog(): InsightData {
  return {
    groups: [{
      title: "Catalog",
      items: [
        { label: "Idea → Build → Approved → Published lifecycle", tone: "blue" as const },
        { label: "Tiffany Solitaire best seller (47× produced)", tone: "green" as const },
        { label: "Digital catalog — every piece we make lives here", tone: "gray" as const },
      ],
    }],
  };
}

function insightsAuctions(): InsightData {
  return {
    groups: [{
      title: "Auctions",
      items: [
        { label: "1 auction ending today", tone: "orange" as const },
        { label: "3 lots active · 2 with bids", tone: "blue" as const },
        { label: "Next auction: Apr 15 onlyjewels.com", tone: "gray" as const },
      ],
    }],
  };
}

/* ── Accounting insights ── */

function deriveAcctEntity(active: string): AcctEntity {
  if (active.startsWith("br")) return "br";
  if (active.startsWith("oj")) return "oj";
  return "gd";
}

function insightsBankLedger(active: string): InsightData {
  const entity = deriveAcctEntity(active);
  const accounts = bankAccountsForEntity(entity);
  const unmatched = countUnmatchedBankTxns(entity);
  const exceptions = countExceptionBankTxns(entity);
  const groups: InsightGroup[] = [];
  if (unmatched > 0 || exceptions > 0) {
    groups.push({
      title: "Attention",
      items: [
        ...(exceptions > 0 ? [{ label: `${exceptions} exception${exceptions > 1 ? "s" : ""} — needs manual review`, tone: "red" as const, navId: active, filter: "exception" }] : []),
        ...(unmatched > 0 ? [{ label: `${unmatched} unmatched transaction${unmatched > 1 ? "s" : ""}`, tone: "orange" as const, navId: active, filter: "unmatched" }] : []),
      ],
    });
  }
  groups.push({
    title: "Accounts",
    items: accounts.map((a) => ({
      label: `${a.label} · ${fmtAcctK(a.balance, a.currency)}`,
      sub: `${a.bankName} · ${a.iban.slice(-8)} · sync ${a.lastSync}`,
      tone: "gray" as const,
      navId: active,
    })),
  });
  return {
    groups,
    actions: unmatched > 0 ? [{ label: "View unmatched", navId: active, filter: "unmatched" }] : [],
  };
}

function insightsCashLedger(active: string): InsightData {
  const entity = deriveAcctEntity(active);
  const boxes = cashBoxesForEntity(entity);
  const txns = cashTxnsForEntity(entity);
  const pending = txns.filter((t) => t.status === "pending");
  const groups: InsightGroup[] = [];
  if (pending.length > 0) {
    groups.push({
      title: `Pending (${pending.length})`,
      items: pending.slice(0, 3).map((t) => ({
        label: `${t.direction === "in" ? "+" : "-"}${fmtAcctK(t.amount, t.currency)} · ${t.description}`,
        sub: t.contact || undefined,
        tone: "orange" as const,
      })),
    });
  }
  groups.push({
    title: "Cash boxes",
    items: boxes.map((b) => ({
      label: `${b.label} · ${fmtAcctK(b.balance, b.currency)}`,
      sub: `Last count: ${b.lastCount}`,
      tone: "gray" as const,
    })),
  });
  return { groups };
}

function insightsCryptoWallet(active: string): InsightData {
  const entity = deriveAcctEntity(active);
  const wallets = cryptoWalletsForEntity(entity);
  if (wallets.length === 0) {
    return { groups: [{ title: "Crypto", items: [{ label: "No wallets configured for this entity", tone: "gray" as const }] }] };
  }
  const total = wallets.reduce((s, w) => s + w.balance, 0);
  return {
    groups: [{
      title: "Wallets",
      items: [
        ...wallets.map((w) => ({
          label: `${w.label} · ${formatNumber(w.balance, { locale: readLocaleFromStorage() })} USDT`,
          sub: `${w.network} · sync ${w.lastSync}`,
          tone: "blue" as const,
        })),
        { label: `Total: ${formatNumber(total, { locale: readLocaleFromStorage() })} USDT`, tone: "gray" as const },
      ],
    }],
  };
}

function insightsJournal(active: string): InsightData {
  const entity = deriveAcctEntity(active);
  const entries = journalEntriesForEntity(entity);
  const unlocked = entries.filter((e) => !e.locked);
  const manual = entries.filter((e) => e.source === "manual").length;
  const auto = entries.filter((e) => e.source === "auto").length;
  const imp = entries.filter((e) => e.source === "import").length;
  const groups: InsightGroup[] = [];
  if (unlocked.length > 0) {
    groups.push({
      title: `Unlocked (${unlocked.length})`,
      items: unlocked.slice(0, 3).map((e) => ({
        label: `${e.ref} · ${fmtAcctK(e.amount, e.currency)}`,
        sub: `${e.debitAccount} → ${e.creditAccount} · ${e.description.slice(0, 40)}`,
        tone: "orange" as const,
      })),
    });
  }
  groups.push({
    title: "Summary",
    items: [
      { label: `${entries.length} entries · ${manual} manual · ${auto} auto · ${imp} import`, tone: "gray" as const },
      { label: `${entries.length - unlocked.length} locked · ${unlocked.length} unlocked`, tone: unlocked.length > 0 ? "orange" as const : "green" as const },
    ],
  });
  return { groups };
}

function insightsSite(navId: string): InsightData | null {
  const site = STOREFRONTS.find((s) => s.navId === navId);
  if (!site) return null;
  const listings = storefrontListings.filter((l) => l.storefrontCode === site.code);
  const published = listings.filter((l) => l.published).length;
  return {
    groups: [{
      title: site.url,
      items: [
        { label: `${site.brand}`, tone: "gray" as const },
        { label: `${site.platform === "shopify" ? "Shopify" : site.platform === "dmdx-feed" ? "DMDX feed" : site.platform === "external" ? "External" : "Custom"} · ${site.status}`, tone: site.status === "Live" ? "green" as const : site.status === "Planned" ? "blue" as const : "gray" as const },
        { label: `${published} published model${published !== 1 ? "s" : ""}`, tone: "gray" as const },
        { label: `Sync: ${site.syncStatus}`, tone: site.syncStatus === "connected" ? "green" as const : "orange" as const },
      ],
    }],
  };
}

function insightsSettings(): InsightData {
  return {
    groups: [{
      title: "SPRKS AI",
      items: [
        { label: "7 agents configured · all active", tone: "green" as const },
        { label: "15 draft card triggers · 10 active", tone: "blue" as const },
        { label: "AI budget: €200/mo · €47 used this month", tone: "gray" as const },
      ],
    }],
  };
}

/* Main insight resolver */
export function computeInsights(
  active: string,
  contactsData: ReadonlyArray<unknown>,
  workOrders: WorkOrderLite[],
): InsightData | null {
  switch (active) {
    case "inbox":        return insightsInbox();
    case "sf-pipe":      return insightsPipeline();
    case "sf-opps":      return insightsOpportunities();
    case "sf-dash":      return insightsSalesDash();
    case "cockpit":      return insightsCockpit();
    case "appointments": return insightsAppointments();
    case "contacts":     return insightsContacts(contactsData);
    case "oj-prd":       return insightsProduction(workOrders);
    case "oj-jew":       return insightsJewelsStock();
    case "oj-fnd":       return insightsFindings();
    case "oj-met":       return insightsMetals();
    case "oj-mnt":       return insightsMountings();
    case "oj-mat":       return insightsMaterials();
    case "oj-cat":       return insightsCatalog();
    case "oj-auc":       return insightsAuctions();
    case "oj-dash":      return insightsOjDash(workOrders);
    case "br-dash":      return insightsBrDash();
    case "gd-dash":     return insightsGdDash();
    case "gd-inv":      return insightsGdInv();
    case "settings":     return insightsSettings();
    default: break;
  }
  if (active === "br-d-s" || active === "br-l-s" || active === "br-g-s") return insightsSingles();
  if (active === "br-d-p" || active === "br-l-p" || active === "br-g-p") return insightsParcels();
  if (active === "br-docs" || active === "oj-docs" || active === "gd-docs") return insightsDocuments(active);
  /* The Books door (br-books / oj-books) opens on its DEFAULT tab — resolve to
     that ledger id so the right rail matches what's actually on screen, and a
     default-tab change in the registry follows here automatically. */
  const booksResolved =
    active === "br-books" || active === "oj-books"
      ? active.replace(/-books$/, `-${DEFAULT_BOOKS_TAB}`)
      : active;
  if (booksResolved === "br-bank" || booksResolved === "oj-bank" || booksResolved === "gd-bank") return insightsBankLedger(booksResolved);
  if (booksResolved === "br-cash" || booksResolved === "oj-cash" || booksResolved === "gd-cash") return insightsCashLedger(booksResolved);
  if (booksResolved === "br-crypto" || booksResolved === "oj-crypto") return insightsCryptoWallet(booksResolved);
  if (booksResolved === "br-journal" || booksResolved === "oj-journal" || booksResolved === "gd-journal") return insightsJournal(booksResolved);
  if (active.startsWith("oj-site-") || active.startsWith("gd-site-")) return insightsSite(active);
  return null;
}
