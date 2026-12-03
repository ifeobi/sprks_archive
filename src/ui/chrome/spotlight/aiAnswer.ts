/* ═══ Spotlight — PART 2b: AI answer engine (from old CommandBar) ═══
   The natural-language answer router: ~280 lines of question parsing that
   maps a typed query ("Tatiana balance", "late production", "margin on
   DS25-HXL1", "cash position") to a data-driven answer + optional nav
   target. PURE (zero React hooks) — extracted verbatim from Spotlight.tsx
   2026-06-17 (arch-spotlight-split) so the question-routing rules can be
   unit-tested at a boundary.

   computeAiAnswer + IS_QUESTION are the public entry points; AI_VERBS,
   the R alias, and the fmtCt formatter stay module-private. The two live
   inputs (contactsData, workOrders) are threaded in as params; the rest
   close over @/data/* singletons + readLocaleFromStorage(), so tests
   inject a data + locale snapshot for determinism. */

import { formatCarat, formatNumber, formatMoney, normalizeLegacyMoney, readLocaleFromStorage } from "@/lib/format";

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
import {
  bankAccounts, bankTransactions, cashBoxes,
  cryptoWallets, fmtAcct, fmtAcctK,
  bankAccountsForEntity, countUnmatchedBankTxns, countExceptionBankTxns,
  cryptoWalletsForEntity,
  journalEntriesForEntity,
  type BankTransaction as BankTxnType,
  type AcctEntity,
} from "@/data/accounting";
import { totalOpenAR, totalOpenAP, totalOverdueAR } from "@/data/documents";
import { STOREFRONTS, storefrontListings } from "@/data/collections";
import { auctionLots, activeLots } from "@/data/auctions";
import type {
  ContactLite, StoneLite, FindingLite, ApptLite, WorkOrderLite, AiAnswer,
} from "./types";

export type { AiAnswer } from "./types";

/* fmtCt / fmtK / fmtKMoney — number shorthands. Duplicated verbatim from
   insights.ts (thin wrappers over formatCarat / formatNumber) to keep the
   two pure modules decoupled — neither imports the other. Behaviour-
   identical. */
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

/* AI answer engine */
/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
type R = Record<string, any>;
/* These stock answers are BR-scoped (they route to br-d-s / br-d-p and read as
   the diamond desk's loose stock). Scope the shared seed arrays to BR so
   SampleJewelryCo stock never inflates the SampleTradingCo stone/parcel tallies. */
const brStonesData = stonesForEntity(stonesData, "br");
const brParcelsData = parcelsForEntity(parcelsData, "br");
const AI_VERBS = /^(show|find|draft|what|how|who|where|when|list|get|check|compare|calculate|margin|balance|tell|give|pull|open|search)/i;
export const IS_QUESTION = (q: string) => q.includes("?") || AI_VERBS.test(q.trim());

export function computeAiAnswer(q: string, contactsData: ReadonlyArray<unknown>, workOrders: WorkOrderLite[]): AiAnswer | null {
  const ql = q.toLowerCase().trim();
  for (const c of contactsData as ContactLite[]) {
    const nameL = (c.name as string).toLowerCase();
    if (ql.includes(nameL) || ql.includes(nameL.split(" ")[0].toLowerCase())) {
      if (/balance|owe|credit|outstanding|debt/.test(ql))
        return { text: `${c.name} — Balance: ${normalizeLegacyMoney(c.bal)}${c.balUsd ? ` (${normalizeLegacyMoney(c.balUsd)})` : ""}\nCredit: ${normalizeLegacyMoney(c.creditLim)} used ${normalizeLegacyMoney(c.creditUsed)}\nConsignment: ${normalizeLegacyMoney(c.consignLim)} used ${normalizeLegacyMoney(c.consignUsed)}\nTerms: ${c.terms} · Risk: ${c.risk}`, navId: "contacts" };
      if (/kyc|compliance|expir/.test(ql))
        return { text: `${c.name} — KYC: ${c.kyc} · Expires: ${c.kycExp} · Risk: ${c.risk}\nDocs: ${(c.kycDocs ?? []).filter((d) => d.s === "pending").length} pending, ${(c.kycDocs ?? []).filter((d) => d.s === "verified").length} verified`, navId: "contacts" };
      if (/deal|revenue|margin|performance/.test(ql))
        return { text: `${c.name} — ${c.deals} deals · ${normalizeLegacyMoney(c.rev)} revenue · ${c.gm} margin\nWin: ${c.winRate} · Response: ${c.responseSpd} · Last: ${c.last}`, navId: "contacts" };
      return { text: `${c.name} · ${c.co} · ${c.city} ${c.flag}\n${c.roleDetail} · ${c.vip ? "VIP" : "Standard"} · ${normalizeLegacyMoney(c.rev)} rev · ${c.deals} deals${c.alert ? `\nAlert: ${c.alert}` : ""}`, navId: "contacts" };
    }
  }
  for (const s of brStonesData as StoneLite[]) {
    if (ql.includes((s.id as string).toLowerCase()))
      return { text: `${s.id} · ${fmtCt(s.ct)}ct ${s.shape} ${s.color} ${s.clar || "—"}\n${s.lab} · ${s.rep || "—"} · ${s.sc}\n${s.loc} ${s.flg} · ${s.own}${s.total ? ` · ${formatMoney(s.total as number, "USD", { decimals: 0, locale: readLocaleFromStorage() })}` : ""}`, navId: "br-d-s" };
  }
  if (/how many.*(stone|diamond|single)/i.test(ql)) {
    const avail = (brStonesData as StoneLite[]).filter((s) => (s.sc as string).startsWith("AVL"));
    return { text: `${brStonesData.length} stones · ${avail.length} available · ${(brStonesData as StoneLite[]).filter((s) => (s.sc as string).startsWith("HLD")).length} held · ${(brStonesData as StoneLite[]).filter((s) => (s.sc as string).startsWith("SLD")).length} sold`, navId: "br-d-s" };
  }
  if (/late|overdue|behind/.test(ql) && /production|wo|work order|job/.test(ql)) {
    const late = workOrders.filter((j) => cardSlack(j) === "red");
    if (late.length === 0) return { text: "No late work orders. All on track.", navId: "oj-prd" };
    return { text: late.map((j) => `${j.id} · ${j.product} · ${j.opLabel} (${j.assigneeFull})`).join("\n"), navId: "oj-prd", filter: "late" };
  }
  if (/finding|clasp|post|jump ring/i.test(ql) && /low|critical|stock/i.test(ql)) {
    const critical = (getFindings() as FindingLite[]).filter((f) => (f.qty as number) <= (f.reorder as number) * 0.5);
    return { text: `${critical.length} critically low:\n${critical.map((f) => `${f.name} — ${f.qty}/${f.reorder} ${f.unit}`).join("\n")}`, navId: "oj-fnd", filter: "critical" };
  }
  /* Accounting AI queries (#5) */
  if (/cash position|bank balance|how much cash|total cash/i.test(ql)) {
    const bankTotal = bankAccounts.reduce((s: number, a: { balance: number }) => s + a.balance, 0);
    const cashTotal = cashBoxes.reduce((s: number, c: { balance: number }) => s + c.balance, 0);
    const cryptoTotal = cryptoWallets.reduce((s: number, w: { balance: number }) => s + w.balance, 0);
    return { text: `Cash position:\nBank: ${bankAccounts.map((a: { label: string; balance: number; currency: string }) => `${a.label}: ${fmtAcct(a.balance, a.currency as "EUR")}`).join(", ")}\nCash boxes: ${fmtAcct(cashTotal, "EUR")}\nCrypto: ${fmtAcct(cryptoTotal, "USDT")}`, navId: "cockpit" };
  }
  if (/unmatched|reconcil|exception/i.test(ql) && /bank|transaction|txn/i.test(ql)) {
    const unmatched = bankTransactions.filter((t: BankTxnType) => t.status === "unmatched" || t.status === "exception");
    if (unmatched.length === 0) return { text: "All bank transactions matched." };
    return { text: `${unmatched.length} unmatched:\n${unmatched.map((t: BankTxnType) => `${t.ref}: ${fmtAcct(t.credit ?? t.debit ?? 0, t.currency)} — ${t.counterparty || "Unknown"} (${t.status})`).join("\n")}`, navId: "br-bank" };
  }
  if (/\bar\b|receivable|owed to us|outstanding/i.test(ql) && !/who|contact/i.test(ql)) {
    return { text: `Total AR: ${fmtAcctK(totalOpenAR("all"), "EUR")}\nOverdue: ${fmtAcctK(totalOverdueAR("all"), "EUR")}\nTotal AP: ${fmtAcctK(totalOpenAP("all"), "EUR")}\nNet: ${fmtAcct(totalOpenAR("all") - totalOpenAP("all"), "EUR", true)}`, navId: "cockpit" };
  }
  if (/payment.*from|paid.*by|received.*from/i.test(ql)) {
    for (const c of contactsData as ContactLite[]) {
      const nameL = (c.name as string).toLowerCase();
      if (ql.includes(nameL) || ql.includes(nameL.split(" ")[0].toLowerCase())) {
        const txns = bankTransactions.filter((t: BankTxnType) => (t.counterparty ?? "").toLowerCase().includes(nameL));
        if (txns.length === 0) return { text: `No bank payments found from/to ${c.name}.`, navId: "contacts" };
        return { text: `${txns.length} bank txns with ${c.name}:\n${txns.map((t: BankTxnType) => `${t.date}: ${t.credit ? "IN" : "OUT"} ${fmtAcct(t.credit ?? t.debit ?? 0, t.currency)} — ${t.description.slice(0, 50)}`).join("\n")}`, navId: `${txns[0].entity}-bank` };
      }
    }
  }
  if (/alert|urgent|critical|cockpit/i.test(ql)) {
    const alerts = getCockpitAlerts();
    if (alerts.length === 0) return { text: "No critical alerts." };
    return { text: alerts.map((a) => `${a.tone === "red" ? "CRITICAL" : "WARNING"}: ${a.title}\n${a.body}`).join("\n\n"), navId: "cockpit", filter: "alerts" };
  }
  if (/appointment|meeting|schedule|today/i.test(ql)) {
    if ((appts as ApptLite[]).length === 0) return { text: "No appointments today." };
    return { text: (appts as ApptLite[]).map((a) => `${a.t} · ${a.contact} — ${a.d}`).join("\n"), navId: "appointments" };
  }
  /* Who is overloaded / workload */
  if (/overloaded|workload|who.*busy|capacity/i.test(ql)) {
    const load: Record<string, number> = {};
    for (const j of workOrders) load[j.assigneeFull] = (load[j.assigneeFull] || 0) + 1;
    const sorted = Object.entries(load).sort(([, a], [, b]) => b - a);
    return { text: sorted.map(([name, n]) => `${name}: ${n} WO${n > 1 ? "s" : ""}${n >= 3 ? " ← overloaded" : ""}`).join("\n"), navId: "oj-prd" };
  }

  /* What's due today */
  if (/due today|today.*due|what.*today/i.test(ql)) {
    const todayAppts = (appts as R[]).map((a) => `${a.t} ${a.contact} — ${a.d}`);
    const atRisk = workOrders.filter((j) => { const s = cardSlack(j); return s === "amber" || s === "red"; });
    let text = "";
    if (todayAppts.length > 0) text += `Appointments:\n${todayAppts.join("\n")}`;
    if (atRisk.length > 0) text += `${text ? "\n\n" : ""}Production due:\n${atRisk.map((j) => `${j.id} · ${j.product} · due ${j.dueAt ?? "—"}`).join("\n")}`;
    if (!text) text = "Nothing urgent due today.";
    return { text };
  }

  /* Compare two contacts */
  if (/compare|vs\.?|versus/i.test(ql)) {
    const contacts = contactsData as R[];
    const found: R[] = [];
    for (const c of contacts) {
      if (ql.includes((c.name as string).toLowerCase()) || ql.includes((c.name as string).split(" ")[0].toLowerCase())) {
        found.push(c);
      }
    }
    if (found.length >= 2) {
      const a = found[0]; const b = found[1];
      return {
        text: `${a.name} vs ${b.name}\n\nRevenue: ${normalizeLegacyMoney(a.rev)} vs ${normalizeLegacyMoney(b.rev)}\nMargin: ${a.gm} vs ${b.gm}\nDeals: ${a.deals} vs ${b.deals}\nWin rate: ${a.winRate} vs ${b.winRate}\nResponse: ${a.responseSpd} vs ${b.responseSpd}\nBalance: ${normalizeLegacyMoney(a.bal)} vs ${normalizeLegacyMoney(b.bal)}\nRisk: ${a.risk} vs ${b.risk}`,
        navId: "contacts",
      };
    }
  }

  /* Margin on a specific stone */
  if (/margin.*[A-Z]{2}[0-9]|[A-Z]{2}[0-9].*margin/i.test(ql)) {
    for (const s of brStonesData as R[]) {
      if (ql.includes((s.id as string).toLowerCase())) {
        const cost = s.purch?.rapAtBuy ?? 0;
        const sell = s.pct ?? 0;
        const loc = readLocaleFromStorage();
        const margin = cost > 0 && sell > 0 ? formatNumber(((sell - cost) / cost) * 100, { decimals: 1, locale: loc }) : "—";
        return {
          text: `${s.id} · ${fmtCt(s.ct)}ct ${s.shape} ${s.color}\nCost: ${formatMoney(cost, "USD", { decimals: 0, locale: loc })}/ct (at buy) · Sell: ${formatMoney(sell, "USD", { decimals: 0, locale: loc })}/ct\nMargin: ${margin}%\nDiscount: ${s.disc}% · Total: ${formatMoney(s.total || 0, "USD", { decimals: 0, locale: loc })}`,
          navId: "br-d-s",
        };
      }
    }
  }

  /* VIP clients */
  if (/vip|top client|best client|important/i.test(ql)) {
    const vips = (contactsData as R[]).filter((c) => c.vip);
    return {
      text: vips.map((c) => `${c.name} · ${c.co} · ${normalizeLegacyMoney(c.rev)} rev · ${c.gm} margin · ${c.deals} deals · ${c.risk}`).join("\n"),
      navId: "contacts",
    };
  }

  /* Overdue anything */
  if (/overdue|past due|late/i.test(ql) && !/production|wo|work order/i.test(ql)) {
    const overdueDocs = (documentsData as R[]).filter((d) => d.status === "Overdue" && d.group !== "shipping");
    const alerts = (contactsData as R[]).filter((c) => c.alert && /overdue/i.test(c.alert));
    let text = "";
    if (overdueDocs.length > 0) text += `Documents:\n${overdueDocs.map((d) => `${d.id} · ${d.subtype} · ${d.contact || "—"} (${d.entity})`).join("\n")}`;
    if (alerts.length > 0) text += `${text ? "\n\n" : ""}Contacts:\n${alerts.map((c) => `${c.name} — ${c.alert}`).join("\n")}`;
    if (!text) text = "No overdue items found.";
    return { text, navId: "cockpit" };
  }

  /* Parcels */
  if (/how many.*(parcel|melee)/i.test(ql)) {
    const totalCt = (brParcelsData as R[]).reduce((s: number, p) => s + (p.ct as number), 0);
    return { text: `${brParcelsData.length} parcels · ${formatCarat(totalCt, { locale: readLocaleFromStorage() })}total\n${(brParcelsData as R[]).filter((p) => p.status === "ACTIVE").length} active · ${(brParcelsData as R[]).filter((p) => p.status === "ON MEMO").length} on memo`, navId: "br-d-p" };
  }

  /* Metal / gold stock */
  if (/gold|metal|alloy|platinum|silver/i.test(ql) && /stock|available|low/i.test(ql)) {
    const low = (metalsAlloys as R[]).filter((a) => {
      const st = computeAlloyState(a.id as string, mergedMetalTxns(), a.priceG as number);
      return (a.reorder as number) > 0 && st.availableG <= (a.reorder as number);
    });
    if (low.length === 0) return { text: "All alloys above their reorder levels.", navId: "oj-met" };
    return { text: low.map((a) => `${a.name} — ${formatNumber(computeAlloyState(a.id as string, mergedMetalTxns(), a.priceG as number).availableG, { decimals: 1, locale: readLocaleFromStorage() })}g free`).join("\n"), navId: "oj-met" };
  }

  /* Bank balance / accounts */
  if (/bank\s*balance|bank\s*account|account\s*balance/i.test(ql)) {
    const entities: AcctEntity[] = ["br", "oj", "gd"];
    const lines = entities.flatMap((e) =>
      bankAccountsForEntity(e).map((a) => `${a.label}: ${fmtAcctK(a.balance, a.currency)} · ${a.bankName}`)
    );
    return { text: lines.length > 0 ? lines.join("\n") : "No bank accounts configured.", navId: "br-bank" };
  }

  /* Unmatched / exception transactions */
  if (/unmatched|exception|reconcil/i.test(ql) && /bank|transaction|txn|recon/i.test(ql)) {
    const entities: AcctEntity[] = ["br", "oj", "gd"];
    const lines = entities.map((e) => {
      const u = countUnmatchedBankTxns(e);
      const ex = countExceptionBankTxns(e);
      return `${e.toUpperCase()}: ${u} unmatched · ${ex} exception${u + ex === 0 ? " ✓" : ""}`;
    });
    return { text: lines.join("\n"), navId: "cockpit" };
  }

  /* Journal entries / unposted */
  if (/journal|unposted|unlocked\s*entr/i.test(ql)) {
    const entities: AcctEntity[] = ["br", "oj", "gd"];
    const lines = entities.map((e) => {
      const entries = journalEntriesForEntity(e);
      const unlocked = entries.filter((j) => !j.locked).length;
      return `${e.toUpperCase()}: ${entries.length} entries · ${unlocked} unlocked`;
    });
    return { text: lines.join("\n"), navId: "br-journal" };
  }

  /* Crypto / USDT / wallet */
  if (/crypto|usdt|wallet|tether/i.test(ql)) {
    const wallets = cryptoWalletsForEntity("br");
    if (wallets.length === 0) return { text: "No crypto wallets configured." };
    const lines = wallets.map((w) => `${w.label}: ${formatNumber(w.balance, { locale: readLocaleFromStorage() })} USDT · ${w.network}`);
    const total = wallets.reduce((s, w) => s + w.balance, 0);
    lines.push(`Total: ${formatNumber(total, { locale: readLocaleFromStorage() })} USDT`);
    return { text: lines.join("\n"), navId: "br-crypto" };
  }

  /* Storefronts / listings */
  if (/storefront|listing|sync.*status|website|e.?commerce|shopify/i.test(ql)) {
    const live = STOREFRONTS.filter((s) => s.status === "Live");
    const published = storefrontListings.filter((l) => l.published).length;
    const firstLive = live[0];
    return {
      text: `${STOREFRONTS.length} sites · ${live.length} live\n${live.map((s) => `${s.url} (${s.platform})`).join("\n")}\n${published} published listings total`,
      navId: firstLive?.navId,
    };
  }

  /* Auctions / bids */
  if (/auction|bid|lot|ending/i.test(ql)) {
    const active = activeLots();
    const ending = auctionLots.filter((l) => l.status === "ending");
    if (active.length === 0 && ending.length === 0) return { text: "No active auctions.", navId: "oj-auc" };
    const lines = [...ending, ...active].slice(0, 5).map((l) =>
      `${l.id} · ${l.title} · ${l.status} · ${l.bidCount} bids · ${formatMoney(l.currentBid, "EUR", { locale: readLocaleFromStorage() })}`
    );
    return { text: lines.join("\n"), navId: "oj-auc" };
  }

  /* Jewels stock / inventory */
  if (/how many.*(jewel|piece|ring|pendant|earring|bracelet|watch)/i.test(ql) || /jewel.*stock|jewel.*inventory/i.test(ql)) {
    const items = jewelsStock as R[];
    const inStock = items.filter((j) => j.status === "In Stock");
    const reserved = items.filter((j) => j.status === "Reserved");
    const totalCost = items.reduce((s: number, j) => s + ((j.cost as number) || 0), 0);
    return {
      text: `${items.length} pieces total · ${fmtKMoney(totalCost, "EUR")} book value\n${inStock.length} in stock · ${reserved.length} reserved · ${items.length - inStock.length - reserved.length} sold/other`,
      navId: "oj-jew",
    };
  }

  /* Mountings stock */
  if (/mounting|shank|head|full mount/i.test(ql) && /stock|low|how many|inventory/i.test(ql)) {
    const items = getMountings() as R[];
    const low = items.filter((m) => (m.qty as number) <= 3);
    return {
      text: `${items.length} mounting styles\n${low.length > 0 ? `${low.length} low stock: ${low.map((m) => `${m.style || m.type} (${m.qty})`).join(", ")}` : "All stock levels OK"}`,
      navId: "oj-mnt",
    };
  }

  /* Deal / purchase history for a contact */
  if (/deal|purchase|order|history|bought/i.test(ql)) {
    for (const c of contactsData as R[]) {
      const nameL = (c.name as string).toLowerCase();
      if (ql.includes(nameL) || ql.includes(nameL.split(" ")[0].toLowerCase())) {
        const contactDeals = (tickets as R[]).filter((t) => t.from === c.name);
        if (contactDeals.length === 0) return { text: `No deals found for ${c.name}.`, navId: "contacts" };
        return {
          text: `${c.name} — ${contactDeals.length} deal${contactDeals.length > 1 ? "s" : ""}\n${contactDeals.slice(0, 5).map((t) => `${t.id} · ${t.title} · ${t.stage}${t.value ? " · " + t.value : ""}`).join("\n")}`,
          navId: "sf-pipe",
        };
      }
    }
  }

  /* Where is / location / shipping for a stone */
  if (/where|location|shipping|ship|track|locate/i.test(ql)) {
    for (const s of brStonesData as R[]) {
      if (ql.includes((s.id as string).toLowerCase())) {
        return {
          text: `${s.id} · ${fmtCt(s.ct)}ct ${s.shape}\nLocation: ${s.loc} ${s.flg}\nShelf: ${s.shf || "—"}\nStatus: ${s.sc}\n${s.doc ? `Document: ${s.doc}` : "No active document"}`,
          navId: "br-d-s",
        };
      }
    }
    /* Generic location query without stone ID */
    if (/where.*stone|stone.*where|diamond.*location/i.test(ql)) {
      const locs: Record<string, number> = {};
      for (const s of brStonesData as R[]) { locs[`${s.loc} ${s.flg}`] = (locs[`${s.loc} ${s.flg}`] || 0) + 1; }
      return {
        text: Object.entries(locs).map(([loc, n]) => `${loc}: ${n} stone${n > 1 ? "s" : ""}`).join("\n"),
        navId: "br-d-s",
      };
    }
  }

  if (/draft|write|compose|send|reply|follow.?up/i.test(ql))
    return { text: "I can help draft that. In Phase B, I'll compose the document and present it for review.\n\nFor now, navigate to the relevant section and use in-screen actions." };
  if (IS_QUESTION(ql))
    return { text: `I don't have a specific answer yet. Try:\n· "Tatiana balance" or "Oleg kyc"\n· "how many stones" or "how many jewels"\n· "late production" or "who is overloaded"\n· "what's due today" or "overdue"\n· "compare Tatiana vs Goldberg"\n· "margin on DS25-HXL1" or "where is DS25-HXL1"\n· "vip clients" or "bank balance"\n· "mountings stock" or "crypto wallet"\n· "inquiries for Oleg" or "auction bids"` };
  return null;
}
