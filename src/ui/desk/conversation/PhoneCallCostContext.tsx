"use client";

/* Per-call cost for the voice rows in a conversation thread.
 *
 *   Brief: src/docs/briefs/phone-costs-visibility-and-voice-cost-model.md
 *   "tiny gray '· $0.02' on each voice row — zero new surface; provenance at the atom."
 *
 * DISPLAY-ONLY. This never computes, derives or adjusts a charge: it reads what
 * the worker already wrote into the immutable ledger and puts it next to the call
 * it belongs to. One JOIN, one lookup, no arithmetic.
 *
 * Delivered by context rather than a prop so `MessageBubble`'s signature — used
 * from several call sites — stays untouched, and so a thread that contains no
 * voice rows does no work at all.
 */

import { createContext, useContext, useEffect, useMemo, useState } from "react";

import type { Message } from "@/data/conversations";
import { DEFAULT_LOCALE, resolveCustom, useFormat, type LocaleConfig } from "@/lib/format";
import { fetchChargesForMessages } from "@/lib/supabase/phoneCostRepo";

/** message id → the provider's own amount string (USD). */
const Ctx = createContext<ReadonlyMap<string, string>>(new Map());

/**
 * Format a provider amount string for the chip WITHOUT arithmetic — trailing
 * zeros are trimmed but at least two decimals are kept, so the number shown is
 * always exactly the number stored.
 *
 * Why not `fmt.money()`: it rounds to 2 decimals, which would print a $0.0059
 * call as "$0.01" — rounding a charge UP on screen. Calls here really are
 * sub-cent (the live rate is about half a cent a minute), so the chip keeps the
 * precision the provider gave us.
 *
 * Everything EXCEPT that precision still follows the operator's own Regional
 * format, read through the shared locale resolver: decimal mark, thousands
 * grouping and which side the $ sits on. The chip used to hard-code "$0.0059"
 * and was the one money string in SPRKS that ignored the picker.
 */
export function formatUsdChip(amount: string, locale: LocaleConfig = DEFAULT_LOCALE): string | null {
  /* The accepted shape mirrors the ledger writer's `normalizeUsdAmount` exactly —
     a dot MUST be followed by at least one digit, so "1." is refused rather than
     silently rendered as $1.00. If the value isn't the shape we expect, we don't
     know we'd be showing it faithfully, so we show nothing. */
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!m) return null;
  const sign = m[1] === "-" ? "-" : "";
  const whole = m[2]!;
  let frac = (m[3] ?? "").replace(/0+$/, "");
  if (frac.length < 2) frac = frac.padEnd(2, "0");
  const { decimal, thousands, currencyPosition } = resolveCustom(locale);
  /* Same grouping rule the shared formatter applies (every three from the
     right); the digits themselves are never touched. */
  const grouped = thousands === "" ? whole : whole.replace(/\B(?=(\d{3})+(?!\d))/g, thousands);
  const body = `${grouped}${decimal}${frac}`;
  /* The sign leads in both layouts — "-€1.234,56", never "€-1.234,56" — and the
     trailing symbol takes a non-breaking space, exactly like formatMoney. */
  return currencyPosition === "before" ? `${sign}$${body}` : `${sign}${body} $`;
}

export function PhoneCallCostProvider({
  messages,
  children,
}: {
  messages: readonly Message[];
  children: React.ReactNode;
}) {
  /* Only voice/whatsapp CALL rows can carry a charge. WhatsApp calls never do
     (they don't traverse DIDWW) but they're cheap to include and the ledger
     simply has no row for them. */
  const callIds = useMemo(() => {
    const ids: string[] = [];
    for (const m of messages) {
      const kind = (m.eventPayload as { kind?: unknown } | undefined)?.kind;
      if (kind === "call" && m.channel === "voice") ids.push(m.id);
    }
    return ids;
  }, [messages]);

  const key = useMemo(() => callIds.join(","), [callIds]);
  const [costs, setCosts] = useState<ReadonlyMap<string, string>>(new Map());

  useEffect(() => {
    if (callIds.length === 0) {
      setCosts((prev) => (prev.size === 0 ? prev : new Map()));
      return;
    }
    let alive = true;
    void fetchChargesForMessages(callIds).then((map) => {
      if (alive) setCosts(map);
    });
    return () => {
      alive = false;
    };
    // `key` is the stable identity of the id list; callIds is derived from it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return <Ctx.Provider value={costs}>{children}</Ctx.Provider>;
}

/** The chip text for one call row, or null when there's no charge to show.
 *  Null is the honest default: an un-ingested call, a WhatsApp call, or an
 *  operator without cost access all render NOTHING rather than "$0.00". */
export function usePhoneCallCost(messageId: string): string | null {
  const costs = useContext(Ctx);
  // Live Regional format — the chip reflows with the picker like every other
  // number on the screen.
  const { locale } = useFormat();
  const raw = costs.get(messageId);
  return raw === undefined ? null : formatUsdChip(raw, locale);
}
