"use client";

/* ─── CreditLimitWatcher ──────────────────────────────────────────────
   App-global, render-nothing listener that surfaces a NON-BLOCKING
   warning when a committed SALE (SI) pushes a customer past their credit
   limit. Ben's locked call (2026-06-14): warn, don't block — the commit
   has already gone through by the time we toast.

   Why a global watcher instead of wiring the Documents commit handler:
   the Documents workspace's `onCommitted` callback ONLY fires for
   in-workspace commits. Selling a stone/parcel or fulfilling an order
   commits the SI straight through `draftDocumentStore.commitDraft`, which
   broadcasts `sprks:document-committed`. Listening to that one signal
   covers every commit path (the primary over-limit case — a big stone
   sale to an already-stretched customer — lives in those non-workspace
   flows).

   Exposure is computed the SAME way the Documents statement view does
   (shared `openReceivableForContact`). Server receivables are fetched
   ON DEMAND at commit time (only when the contact actually HAS a limit —
   the rare path), so a commit right after page load, or a stale cache,
   can't make us miss an over-limit customer. The limit string is parsed
   K/M-aware via the shared `parseCreditLimit`. Comparison stays within the
   entity's booking currency (BR = USD, OJ/GD = EUR) — magnitudes only, no
   fabricated FX. */

import { useEffect, useRef } from "react";
import { useToast } from "@/ui/Toast";
import { useFormat } from "@/lib/format";
import { useDeskStore } from "@/ui/desk/DeskStore";
import { useDraftDocuments } from "@/logic/stores/draftDocumentStore";
import {
  documentsData,
  parseCreditLimit,
  openReceivableForContact,
  evaluateCreditWarning,
  type Document,
  type DocEntity,
} from "@/data/documents";
import { convertAmount, creditExposureEur } from "@/data/accounting";
import { fetchDocuments } from "@/lib/supabase/documentsRepo";
import { supabaseConfigured } from "@/lib/supabase/client";

export function CreditLimitWatcher() {
  const toast = useToast();
  const fmt = useFormat();
  const { contacts } = useDeskStore();
  const { drafts } = useDraftDocuments();

  /* Keep the latest store data in a ref so the (stable) event handler
     always reads fresh values without re-subscribing every render. */
  const latest = useRef({ contacts, drafts });
  latest.current = { contacts, drafts };

  useEffect(() => {
    const onCommitted = async (e: Event) => {
      const doc = (e as CustomEvent).detail?.doc as Document | undefined;
      /* Only SALES create a receivable. Other subtypes never warn. */
      if (!doc || doc.subtype !== "SI") return;
      const entity = doc.entity as DocEntity | undefined;
      if (!entity) return;

      const { contacts, drafts } = latest.current;

      /* Limit lookup — by legacy contact id, name as fallback for
         walk-ins / legacy docs. No limit set → no warning (the norm, so
         we bail BEFORE any fetch). */
      const contact =
        contacts.find((c: { id?: number }) => c.id === doc.contactId) ??
        contacts.find((c: { name?: string }) => c.name === doc.contact);
      const limit = parseCreditLimit(
        (contact as { creditLim?: string } | undefined)?.creditLim,
      );
      if (limit == null) return;

      /* Authoritative server receivables, fetched fresh at commit time so a
         not-yet-loaded or stale cache can't undercount exposure. Best-effort:
         if Supabase is unreachable we fall back to the in-memory draft store
         + seed (the same honest fallback the Documents page uses with no DB). */
      let serverDocs: Document[] = [];
      if (supabaseConfigured()) {
        try {
          serverDocs = (await fetchDocuments()) as Document[];
        } catch {
          serverDocs = [];
        }
      }

      /* Net open receivable for this contact, EXCLUDING the just-committed
         doc (added back explicitly below so render timing can't drop it),
         from the same live sources Documents blends, deduped by doc no. */
      const committedFromStore = drafts.filter((d) => d.lifecycle === "committed");
      const seen = new Set<string>();
      const others: Document[] = [];
      for (const d of [...serverDocs, ...committedFromStore, ...documentsData]) {
        if (!d || d.doc === doc.doc || seen.has(d.doc)) continue;
        seen.add(d.doc);
        others.push(d);
      }
      const { byCurrency } = openReceivableForContact(others, doc.contact, entity);

      /* Credit limits are EUR-denominated everywhere, so the check MUST happen
         in EUR — not the entity book currency. Movement cards now keep their
         STATED currency verbatim, so one contact's open AR can span several
         currencies (e.g. an open USD SI + an open AED SI). Summing raw
         magnitudes and converting the lump at a SINGLE rate (the old bug)
         over- or under-states exposure up to ~3×. creditExposureEur converts
         EACH leg at its own rate and floors each at 0, so a credit balance in
         one currency can't fabricate FX to mask a real debt in another (the
         statement engine's locked per-currency-independence rule). */
      const exposureInEur = creditExposureEur(byCurrency);
      const rawNew = Math.max(0, (doc.amountNum ?? 0) - (doc.amountPaid ?? 0));
      const newAmount = convertAmount(rawNew, doc.amountCurrency ?? "EUR", "EUR");

      const { over, overBy } = evaluateCreditWarning({
        limit,
        exposureBefore: exposureInEur,
        newAmount,
      });
      if (!over) return;

      const cur = "EUR";
      toast.show(
        `⚠ ${doc.contact} is ${fmt.money(overBy, cur, { decimals: 0 })} over their ` +
          `${fmt.money(limit, cur, { decimals: 0 })} credit limit — committed anyway`,
        "warn",
      );
    };

    window.addEventListener("sprks:document-committed", onCommitted);
    return () => window.removeEventListener("sprks:document-committed", onCommitted);
  }, [toast, fmt]);

  return null;
}
