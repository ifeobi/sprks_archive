"use client";

/* AgentDetailsPanel — read-only details for a contact who acts as a
 * buying-agent / selling-agent / referrer. Renders only when the
 * contact has at least one agent capability AND has agent details on
 * file (otherwise returns null and the consumer doesn't see it).
 *
 * Pure display. Edit affordance lands when the Contact edit drawer
 * grows an agent-details sub-form.
 *
 * See src/docs/briefs/contact-capabilities.md.
 */

import type { AgentDetails, ContactCapability } from "@/data/contact-capabilities";
import { CAPABILITY_LABELS } from "@/data/contact-capabilities";
import { RoleChip } from "@/ui/shared/RoleChip";
import { formatNumber, readLocaleFromStorage } from "@/lib/format";

type Props = {
  details: AgentDetails;
  /** Capabilities present on the contact — so the panel header can
   *  surface which agent role(s) this contact plays. */
  capabilities: ContactCapability[];
  /** Optional name lookup for authorizedClients ID resolution. */
  resolveContactName?: (id: number) => string | undefined;
};

export function AgentDetailsPanel({
  details,
  capabilities,
  resolveContactName,
}: Props) {
  const agentCaps = capabilities.filter(
    (c) => c === "buying-agent" || c === "selling-agent" || c === "referrer",
  );

  return (
    <section className="rounded-lg border border-gray-200 bg-gray-50 p-3">
      {/* Header */}
      <div className="flex items-center gap-2 mb-2.5">
        <span className="text-[10px] font-semibold text-gray-700 uppercase tracking-wider">
          ✦ Agent details
        </span>
        <div className="flex items-center gap-1">
          {agentCaps.map((c) => (
            <RoleChip key={c} label={CAPABILITY_LABELS[c]} token={c} size="sm" />
          ))}
        </div>
      </div>

      {/* Body — two-column compact layout */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11px]">
        <DetailRow label="Commission">
          <span className="font-mono tabular-nums">
            {formatNumber(details.commissionPct, { maxDecimals: 2, locale: readLocaleFromStorage() })}%
          </span>
          <span className="text-gray-400"> · {details.commissionCurrency}</span>
        </DetailRow>

        <DetailRow label="Payment terms">{details.paymentTerms}</DetailRow>

        <DetailRow label="Markets">
          <div className="flex items-center gap-1 flex-wrap">
            {details.markets.length > 0 ? (
              details.markets.map((m) => (
                <span
                  key={m}
                  className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] bg-white border border-gray-200 text-gray-700"
                >
                  {m}
                </span>
              ))
            ) : (
              <span className="text-gray-400">—</span>
            )}
          </div>
        </DetailRow>

        {details.pendingCommission && (
          <DetailRow label="Pending commission">
            <span className="font-mono tabular-nums text-amber-700">
              {details.pendingCommission}
            </span>
          </DetailRow>
        )}

        {capabilities.includes("buying-agent") && (
          <DetailRow label="Authorized clients" wide>
            {details.authorizedClients.length === 0 ? (
              <span className="text-gray-400 text-[10px]">
                Open — any of our clients can use this agent
              </span>
            ) : (
              <div className="flex items-center gap-1 flex-wrap">
                {details.authorizedClients.map((id) => {
                  const name = resolveContactName?.(id) ?? `#${id}`;
                  return (
                    <span
                      key={id}
                      className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] bg-white border border-gray-200 text-gray-700"
                    >
                      {name}
                    </span>
                  );
                })}
              </div>
            )}
          </DetailRow>
        )}
      </div>

      {details.notes && (
        <div className="mt-2.5 pt-2 border-t border-gray-200 text-[11px] text-gray-700 leading-relaxed">
          {details.notes}
        </div>
      )}

      <div className="mt-2 text-[9px] text-gray-400 leading-snug">
        Read-only this pass. Edit affordance lands with the Contact edit drawer.
      </div>
    </section>
  );
}

function DetailRow({
  label,
  wide,
  children,
}: {
  label: string;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={wide ? "col-span-2" : ""}>
      <div className="text-[9px] font-semibold uppercase tracking-wider text-gray-400 mb-0.5">
        {label}
      </div>
      <div className="text-gray-800">{children}</div>
    </div>
  );
}
