"use client";

/* ═══ TradeProposalCards — renders the ai_trade_proposals feed in the rail ═══
   Brief: src/docs/briefs/trade-cards.md.

   Given the open proposals for the conversation on screen, resolve each kind
   through the card registry (lazy component behind Suspense) and render it. A
   kind the registry doesn't know renders NOTHING (never crash on a feed row
   from a newer worker). The whole block sits BELOW the rail's client-derived
   proposals — agent suggestions rank under the urgent client-driven ones. */

import { Suspense, lazy, useMemo, type ComponentType, type LazyExoticComponent } from "react";
import { proposalCardEntry, type ProposalCardProps } from "@/logic/desk/proposalCardRegistry";
import type { TradeProposalRow } from "@/lib/supabase/tradeProposalsRepo";
import { TradeCardActionsProvider, type TradeCardActions } from "./TradeCardActions";
/* Side-effect: registers want / stock_match / sighting_match / relay once. */
import "./registerTradeCards";

/* React.lazy must be created ONCE per kind (a fresh lazy() each render would
   remount + refetch the chunk), so cache the wrapper at module scope. */
const lazyByKind = new Map<string, LazyExoticComponent<ComponentType<ProposalCardProps>>>();

/** A client that outlives a deploy/rebuild holds chunk URLs that no longer
    exist — the lazy import then rejects and the card would sit on the
    Suspense fallback forever (live-caught: an eternal "✦ loading…" with no
    error and no way out). Render an honest one-liner instead; a reload gets
    the fresh chunk. The failed lazy is evicted so the next mount retries. */
function BrokenCardNotice() {
  return (
    <li className="text-[9px] text-gray-400 px-0.5">
      ✦ This suggestion can't display right now — reload the page to see it.
    </li>
  );
}

function cardFor(kind: string): LazyExoticComponent<ComponentType<ProposalCardProps>> | null {
  const entry = proposalCardEntry(kind);
  if (!entry || entry.builtin || !entry.loader) return null;
  let C = lazyByKind.get(kind);
  if (!C) {
    const loader = entry.loader;
    C = lazy(() =>
      loader().catch(() => {
        lazyByKind.delete(kind);
        return { default: BrokenCardNotice as ComponentType<ProposalCardProps> };
      }),
    );
    lazyByKind.set(kind, C);
  }
  return C;
}

export function TradeProposalCards({
  proposals,
  actions,
}: {
  proposals: TradeProposalRow[];
  actions: TradeCardActions;
}) {
  const rows = useMemo(
    () => proposals.filter((p) => p.status === "proposed"),
    [proposals],
  );
  if (rows.length === 0) return null;

  return (
    <TradeCardActionsProvider value={actions}>
      <ul className="space-y-1.5 mt-2">
        {rows.map((p) => {
          const C = cardFor(p.kind);
          if (!C) return null;
          return (
            <Suspense
              key={p.id}
              fallback={<li className="text-[9px] text-gray-400 px-0.5">✦ loading…</li>}
            >
              <C
                proposalId={p.id}
                kind={p.kind}
                conversationId={p.conversationId}
                inquiryId={p.inquiryId ?? undefined}
                ticketId={p.ticketId ?? undefined}
                candidateId={p.candidateId ?? undefined}
                payload={p.payload}
              />
            </Suspense>
          );
        })}
      </ul>
    </TradeCardActionsProvider>
  );
}
