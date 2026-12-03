"use client";

/* ═══ EntitySites — Sites & DMDX section ═══

   Per-site overview pulled from STOREFRONTS in collections.ts. Each site
   shows status, platform, sync state. Detail config (webhooks, scopes)
   lives inside the SiteDashboard's IntegrationFooter.

   Used by: OJ (primary), could also serve GD if storefronts are added */

import { Pill, type PillTone } from "@/ui/Shared";
import { STOREFRONTS, type StorefrontSite } from "@/data/collections";

/* ─── Props ─── */

type EntitySitesProps = {
  entity: "br" | "oj" | "gd";
};

/* ─── Component ─── */

export function EntitySites({ entity }: EntitySitesProps) {
  const sites = STOREFRONTS.filter((s: StorefrontSite) => s.entity === entity);
  const entityLabel =
    entity === "oj" ? "SampleJewelryCo" :
    entity === "gd" ? "SampleRetailCo" :
    "SampleTradingCo";

  return (
    <div className="max-w-3xl space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Connected storefronts, sync status, and platform adapters. Webhook secrets,
        API keys, and scopes live inside each Site Dashboard&apos;s integration footer.
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <table className="w-full text-[11px]">
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200 text-[9px] uppercase text-gray-400 tracking-wider">
              <th className="px-3 py-2 text-left">Domain</th>
              <th className="px-3 py-2 text-left">Brand</th>
              <th className="px-3 py-2 text-left">Platform</th>
              <th className="px-3 py-2 text-left">Status</th>
              <th className="px-3 py-2 text-left">Sync</th>
            </tr>
          </thead>
          <tbody>
            {sites.map((site) => {
              const platformLabel =
                site.platform === "shopify" ? "Shopify" :
                site.platform === "custom" ? "Custom" :
                site.platform === "dmdx-feed" ? "DMDX feed" :
                "External";
              const statusTone: PillTone =
                site.status === "Live" ? "green" :
                site.status === "Planned" ? "orange" : "gray";
              const syncTone: PillTone =
                site.syncStatus === "connected" ? "green" :
                site.syncStatus === "syncing" ? "blue" : "red";
              return (
                <tr key={site.code} className="border-b border-gray-100 hover:bg-gray-50/60">
                  <td className="px-3 py-2 font-medium text-gray-800">{site.url}</td>
                  <td className="px-3 py-2 text-[10px] text-gray-500">{site.brand}</td>
                  <td className="px-3 py-2 text-[10px] text-gray-500">{platformLabel}</td>
                  <td className="px-3 py-2"><Pill t={statusTone}>{site.status}</Pill></td>
                  <td className="px-3 py-2"><Pill t={syncTone}>{site.syncStatus}</Pill></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="text-[10px] text-gray-400 leading-relaxed">
        Click any site in the main sidebar (under {entityLabel} → Sites)
        to open its full dashboard with webhooks, KPIs, orders feed, and integration config.
      </div>
    </div>
  );
}
