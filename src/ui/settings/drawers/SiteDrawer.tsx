"use client";

import { useEffect, useState } from "react";
import { Pill, type PillTone } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";
import { getStorefrontByNavId, type StorefrontSite } from "@/data/collections";
import { KbChip } from "@/ui/settings/drawers/KbChip";
import { DrawerAdminOnlyNote } from "@/ui/settings/drawers/DrawerAdminOnlyNote";
import { canEditLane } from "@/ui/settings/settingsAccess";

/* ═══ SiteDrawer — per-storefront settings ═══

   Opens on `oj-site-*` / `gd-site-*` screens. The parent entity drawer
   (Identity/Bank/Pricing) is the wrong scope when you're on a specific
   site — you want this site's webhook endpoints, API credentials, sync
   direction, abandoned-cart rules, and SEO defaults.

   Tabs:
   - Webhooks       — order created/paid/fulfilled endpoints
   - API keys       — token/scope management
   - Inventory sync — direction, frequency, conflict strategy
   - Abandoned cart — retry cadence, discount codes
   - SEO            — meta defaults, robots, sitemap
*/

type Tab = { id: string; label: string };

const TABS: Tab[] = [
  { id: "webhooks", label: "Webhooks" },
  { id: "api", label: "API keys" },
  { id: "sync", label: "Inventory sync" },
  { id: "cart", label: "Abandoned cart" },
  { id: "seo", label: "SEO" },
];

type Props = {
  open: boolean;
  onClose: () => void;
  active: string;
  onOpenKb?: (conceptId: string) => void;
  initialTab?: string;
};

export function SiteDrawer({ open, onClose, active, onOpenKb, initialTab }: Props) {
  const site = getStorefrontByNavId(active);
  const [activeTab, setActiveTab] = useState("webhooks");

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  /* Defense-in-depth: storefront site config (webhooks / API keys / inventory
     sync) is admin-level and lives OUTSIDE the SETTINGS_INDEX lane registry —
     so the per-tab lane gate the other drawers use would fall back to "section"
     (editable by all) here. Gate the WHOLE drawer on the admin lane instead,
     matching shouldShowSettingsGear's moduleId==="site" fail-closed. The Header
     already hides the gear for non-admins; this keeps the webhooks/API-keys
     panels from rendering even if the drawer is ever force-opened via deep-link. */
  const canEdit = canEditLane("admin");

  const title = site ? `${site.name} site settings` : "Site settings";

  return (
    <>
      <div className="fixed inset-0 scrim-drawer z-40" onClick={onClose} aria-hidden="true" />
      <div className="fixed top-0 right-0 bottom-0 w-full sm:w-[540px] max-w-[95vw] bg-white border-l border-gray-200 shadow-2xl z-50 flex flex-col animate-[slideInRight_180ms_ease-out]" role="dialog" aria-modal="true">
        <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-3 shrink-0">
          <div className="text-[13px] font-semibold text-gray-900 flex-1 flex items-center gap-2 min-w-0">
            <span className="truncate">{title}</span>
            {site && (
              <span className="text-[9px] font-mono text-gray-400 truncate">{site.url}</span>
            )}
          </div>
          {onOpenKb && <KbChip conceptId="sites" label="Sites" onOpenKb={onOpenKb} />}
          <button onClick={onClose} className="w-6 h-6 flex items-center justify-center rounded hover:bg-gray-100 text-gray-500 shrink-0" aria-label="Close" title="Close (Esc)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
          </button>
        </div>

        {canEdit && (
          <div className="border-b border-gray-200 px-4 shrink-0">
            <div className="flex items-center overflow-x-auto">
              {TABS.map((t) => (
                <button key={t.id} onClick={() => setActiveTab(t.id)} className={`px-3 py-2 text-[11px] font-medium border-b-2 whitespace-nowrap transition-colors ${activeTab === t.id ? "border-gray-900 text-gray-900" : "border-transparent text-gray-400 hover:text-gray-600"}`}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {!canEdit ? (
            <DrawerAdminOnlyNote />
          ) : (
            <>
              {!site && <UnknownSite navId={active} />}
              {site && activeTab === "webhooks" && <Webhooks site={site} />}
              {site && activeTab === "api" && <ApiKeys site={site} />}
              {site && activeTab === "sync" && <InventorySync site={site} />}
              {site && activeTab === "cart" && <AbandonedCart site={site} />}
              {site && activeTab === "seo" && <Seo site={site} />}
            </>
          )}
        </div>
      </div>
      <style>{`@keyframes slideInRight{from{transform:translateX(100%);opacity:0}to{transform:translateX(0);opacity:1}}`}</style>
    </>
  );
}

function UnknownSite({ navId }: { navId: string }) {
  return (
    <div className="bg-gray-50 border border-gray-200 rounded-lg p-5 text-center">
      <div className="text-[12px] font-medium text-gray-700 mb-1">No site record</div>
      <div className="text-[11px] text-gray-500">
        Nav id <code className="font-mono text-[10px] bg-gray-100 px-1.5 py-0.5 rounded">{navId}</code> isn&apos;t in STOREFRONTS.
      </div>
    </div>
  );
}

/* ─── Webhooks ─── */

type WebhookEvent = { event: string; url: string; tone: PillTone; status: string; desc: string };

function webhooksForSite(site: StorefrontSite): WebhookEvent[] {
  const base =
    site.platform === "shopify" ? "https://sprks.biggerrocks.com/webhooks/shopify" :
    site.platform === "custom"  ? "https://sprks.biggerrocks.com/webhooks/custom" :
    site.platform === "dmdx-feed" ? "https://sprks.biggerrocks.com/webhooks/dmdx" :
                                    "https://sprks.biggerrocks.com/webhooks/external";
  const tenant = `/${site.code.toLowerCase()}`;
  return [
    { event: "order/created",   url: `${base}${tenant}/order-created`,   tone: "green",  status: "Active",  desc: "New orders land in Desk Inbox as a ticket" },
    { event: "order/paid",      url: `${base}${tenant}/order-paid`,      tone: "green",  status: "Active",  desc: "Triggers PI (proforma) generation + email" },
    { event: "order/fulfilled", url: `${base}${tenant}/order-fulfilled`, tone: "green",  status: "Active",  desc: "Closes the SI, updates inventory" },
    { event: "order/cancelled", url: `${base}${tenant}/order-cancelled`, tone: "orange", status: "Retry",   desc: "Restore stock, refund flow (manual review)" },
    { event: "inventory/level", url: `${base}${tenant}/inventory-level`, tone: "green",  status: "Active",  desc: "Reconciles local counts after external edits" },
    { event: "customer/created", url: `${base}${tenant}/customer-created`, tone: "gray", status: "Disabled", desc: "Auto-create contact (disabled — Contacts is manual-entry)" },
  ];
}

function Webhooks({ site }: { site: StorefrontSite }) {
  const toast = useToast();
  const hooks = webhooksForSite(site);
  return (
    <div className="space-y-4">
      <div>
        <div className="text-[14px] font-semibold text-gray-900">Webhooks</div>
        <div className="text-[11px] text-gray-500 mt-0.5">
          Event endpoints that {site.name} posts to when platform state changes. Failed deliveries retry with exponential backoff for 24h.
        </div>
      </div>
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        {hooks.map((h) => (
          <div key={h.event} className="group px-4 py-2.5 border-b border-gray-50 hover:bg-gray-50/50">
            <div className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[12px] font-mono font-medium text-gray-800">{h.event}</span>
                  <Pill t={h.tone}>{h.status}</Pill>
                </div>
                <div className="text-[10px] text-gray-400 truncate mt-0.5">{h.url}</div>
                <div className="text-[11px] text-gray-500 mt-1">{h.desc}</div>
              </div>
              <button
                onClick={() => toast.show(
                  `Webhook editor isn't wired yet — manage ${h.event} on the storefront admin until SPRKS owns the config write-path.`,
                  "warn",
                )}
                className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500 shrink-0"
              >
                Edit
              </button>
            </div>
          </div>
        ))}
      </div>
      <button
        onClick={() => toast.show(
          `Test-delivery sender isn't wired yet — trigger a test from the storefront's webhook admin to verify the endpoint.`,
          "warn",
        )}
        className="text-[11px] font-medium px-2.5 py-1 rounded border border-gray-200 hover:bg-gray-50 text-gray-600"
      >
        Send test delivery
      </button>
    </div>
  );
}

/* ─── API keys ─── */

function ApiKeys({ site }: { site: StorefrontSite }) {
  const toast = useToast();
  const keys = (() => {
    if (site.platform === "shopify") {
      return [
        { label: "Admin API access token", value: "shpat_••••••••••••••••a4f2", rotated: "2026-02-12", scopes: site.shopify?.scopes?.length ?? 0 },
        { label: "Storefront API token",    value: "shpca_••••••••••••••••d8e9", rotated: "2026-03-01", scopes: 2 },
      ];
    }
    if (site.platform === "custom") {
      return [
        { label: "Bearer token",         value: "sk_live_••••••••••••12cd", rotated: "2026-02-20", scopes: 4 },
        { label: "Webhook signing key",  value: "whsec_••••••••••••fa21",   rotated: "2026-01-30", scopes: 0 },
      ];
    }
    if (site.platform === "dmdx-feed") {
      return [
        { label: "DMDX feed key",   value: "dmdx_••••••••••••7a3e", rotated: "2026-03-14", scopes: 2 },
      ];
    }
    return [
      { label: "External API key",  value: "xt_••••••••••••0192",   rotated: "2026-02-02", scopes: 1 },
    ];
  })();

  return (
    <div className="space-y-4">
      <div>
        <div className="text-[14px] font-semibold text-gray-900">API keys</div>
        <div className="text-[11px] text-gray-500 mt-0.5">
          Credentials used by SPRKS to read and write {site.name}. Rotate keys quarterly. Never commit to git.
        </div>
      </div>
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        {keys.map((k) => (
          <div key={k.label} className="group px-4 py-2.5 border-b border-gray-50 hover:bg-gray-50/50 flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <div className="text-[12px] font-medium text-gray-800">{k.label}</div>
              <div className="text-[11px] font-mono text-gray-500 mt-0.5">{k.value}</div>
              <div className="text-[10px] text-gray-400 mt-0.5">
                Last rotated {k.rotated}{k.scopes > 0 ? ` · ${k.scopes} scopes` : ""}
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={() => toast.show(
                  `Reveal-secret isn't wired yet — find the full ${k.label} on the storefront admin's API page, never paste it into chat.`,
                  "warn",
                )}
                className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
              >
                Reveal
              </button>
              <button
                onClick={() => toast.show(
                  `Rotate-key isn't wired yet — rotate ${k.label} from the storefront admin, then update the value in .env locally.`,
                  "warn",
                )}
                className="opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500"
              >
                Rotate
              </button>
            </div>
          </div>
        ))}
      </div>
      {site.platform === "shopify" && site.shopify?.scopes && (
        <div>
          <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Granted scopes</div>
          <div className="flex flex-wrap gap-1.5">
            {site.shopify.scopes.map((s) => (
              <span key={s} className="text-[10px] font-mono text-gray-600 bg-gray-100 px-2 py-0.5 rounded">{s}</span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ─── Inventory sync ─── */

function InventorySync({ site }: { site: StorefrontSite }) {
  const toast = useToast();
  return (
    <div className="space-y-4">
      <div>
        <div className="text-[14px] font-semibold text-gray-900">Inventory sync</div>
        <div className="text-[11px] text-gray-500 mt-0.5">
          How {site.name} receives stock updates from SPRKS and whether it can push back changes.
          Conflicts resolve to SPRKS by default (this is the system of record).
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Sync direction</div>
        {([
          { dir: "SPRKS → site", label: "Push stock levels, prices, publish toggles", active: true },
          { dir: "Site → SPRKS", label: "Pull order quantities, cart events", active: true },
          { dir: "Site writes inventory", label: "Let the site decrement stock independently", active: false },
        ] as const).map((d) => (
          <div key={d.dir} className="flex items-center gap-3 py-1">
            <span className={`w-2 h-2 rounded-full shrink-0 ${d.active ? "bg-emerald-400" : "bg-gray-300"}`} />
            <div className="flex-1 min-w-0">
              <div className="text-[12px] font-medium text-gray-800">{d.dir}</div>
              <div className="text-[10px] text-gray-400">{d.label}</div>
            </div>
            <button
              onClick={() => toast.show(
                `Sync-direction toggle isn't wired yet — change "${d.dir}" on the storefront admin and the sync worker will follow on next run.`,
                "warn",
              )}
              className="text-[10px] font-medium px-2 py-0.5 rounded border border-gray-200 text-gray-600 hover:bg-gray-50"
            >
              {d.active ? "On" : "Off"}
            </button>
          </div>
        ))}
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Schedule &amp; strategy</div>
        {([
          { label: "Frequency", value: "every 5 min (delta)", desc: "Poll for inventory drift when webhooks miss" },
          { label: "Full resync", value: "daily 03:00 CET", desc: "Reconciles after the overnight accounting rollup" },
          { label: "Conflict strategy", value: "SPRKS wins", desc: "If counts disagree, local state overrides remote" },
          { label: "Pre-order allowed", value: site.platform === "shopify" ? "Yes" : "No", desc: "Zero-stock pieces can still accept orders" },
        ] as const).map((r) => (
          <div key={r.label} className="flex items-center gap-3 py-0.5">
            <div className="flex-1 min-w-0">
              <div className="text-[12px] font-medium text-gray-800">{r.label}</div>
              <div className="text-[10px] text-gray-400">{r.desc}</div>
            </div>
            <span className="text-[11px] tabular-nums font-medium text-gray-700">{r.value}</span>
            <button
              onClick={() => toast.show(
                `Sync schedule editor isn't wired yet — change "${r.label}" by editing the storefront's sync config directly.`,
                "warn",
              )}
              className="text-[10px] font-medium px-2 py-0.5 rounded border border-gray-200 text-gray-500 hover:bg-gray-50"
            >
              Edit
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ─── Abandoned cart ─── */

function AbandonedCart({ site }: { site: StorefrontSite }) {
  const toast = useToast();
  return (
    <div className="space-y-4">
      <div>
        <div className="text-[14px] font-semibold text-gray-900">Abandoned cart recovery</div>
        <div className="text-[11px] text-gray-500 mt-0.5">
          Automated follow-ups when a {site.name} shopper leaves without checking out. Sends via the brand&apos;s default email domain.
        </div>
      </div>
      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-2.5">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Sequence</div>
        {([
          { t: "1h after abandon",  subj: "Still thinking it over?", desc: "Soft reminder with the exact item + photo", active: true },
          { t: "24h after abandon", subj: "Your piece is still reserved", desc: "Adds 5% discount code · 48h expiry",   active: true },
          { t: "72h after abandon", subj: "Last chance before it goes back", desc: "Final touch · no further emails",   active: false },
        ] as const).map((s) => (
          <div key={s.t} className="flex items-center gap-3 py-1">
            <span className={`w-2 h-2 rounded-full shrink-0 ${s.active ? "bg-emerald-400" : "bg-gray-300"}`} />
            <div className="flex-1 min-w-0">
              <div className="text-[12px] font-medium text-gray-800 truncate">{s.t} · {s.subj}</div>
              <div className="text-[10px] text-gray-400 truncate">{s.desc}</div>
            </div>
            <button
              onClick={() => toast.show(
                `Abandoned-cart step toggle isn't wired yet — manage "${s.t}" from the storefront's email automation admin.`,
                "warn",
              )}
              className="text-[10px] font-medium px-2 py-0.5 rounded border border-gray-200 text-gray-600 hover:bg-gray-50"
            >
              {s.active ? "On" : "Off"}
            </button>
          </div>
        ))}
      </div>
      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-2">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Discount policy</div>
        <div className="flex items-center justify-between py-1">
          <div>
            <div className="text-[12px] font-medium text-gray-800">Max discount per cart</div>
            <div className="text-[10px] text-gray-400">Safety cap across the sequence</div>
          </div>
          <span className="text-[11px] tabular-nums font-medium text-gray-700">10%</span>
        </div>
        <div className="flex items-center justify-between py-1">
          <div>
            <div className="text-[12px] font-medium text-gray-800">Min cart value</div>
            <div className="text-[10px] text-gray-400">Below this threshold, no recovery email sent</div>
          </div>
          <span className="text-[11px] tabular-nums font-medium text-gray-700">€500</span>
        </div>
      </div>
    </div>
  );
}

/* ─── SEO ─── */

function Seo({ site }: { site: StorefrontSite }) {
  const toast = useToast();
  return (
    <div className="space-y-4">
      <div>
        <div className="text-[14px] font-semibold text-gray-900">SEO &amp; metadata</div>
        <div className="text-[11px] text-gray-500 mt-0.5">
          Default meta templates applied to product + collection pages on {site.url}. Page-level overrides live on each model.
        </div>
      </div>
      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
        {([
          { label: "Title template", value: "{model} · {collection} — {brand}", desc: "Product-page <title> pattern" },
          { label: "Description template", value: "{description_short} · {carat}ct {color} {clarity}", desc: "Meta description fallback when blank" },
          { label: "Canonical domain", value: site.url, desc: "Sets the rel=canonical base" },
          { label: "robots.txt policy", value: site.status === "Live" ? "index,follow" : "noindex,nofollow", desc: "Auto-derived from site status" },
          { label: "Sitemap", value: `${site.url}/sitemap.xml`, desc: "Regenerated on every catalog publish" },
          { label: "Open Graph default image", value: `${site.code.toLowerCase()}-og.jpg`, desc: "Shown when a page lacks its own OG image" },
        ] as const).map((r) => (
          <div key={r.label} className="flex items-center gap-3 py-0.5">
            <div className="flex-1 min-w-0">
              <div className="text-[12px] font-medium text-gray-800">{r.label}</div>
              <div className="text-[10px] text-gray-400 mt-0.5">{r.desc}</div>
            </div>
            <span className="text-[11px] font-mono text-gray-700 text-right truncate max-w-[200px]">{r.value}</span>
            <button
              onClick={() => toast.show(
                `SEO template editor isn't wired yet — change "${r.label}" on the storefront's SEO settings page.`,
                "warn",
              )}
              className="text-[10px] font-medium px-2 py-0.5 rounded border border-gray-200 text-gray-500 hover:bg-gray-50 shrink-0"
            >
              Edit
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
