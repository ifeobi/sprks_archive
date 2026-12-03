"use client";

/* ═══ settingsPanels — the ONE place that maps a setting to its panel ═══

   Keyed by module id + tab id. BOTH the single Settings front door
   (SettingsHub) and every per-screen ⚙ drawer render their content
   through `renderSettingPanel()` here, so the component wiring never
   forks between the two views (locked 2026-06-19, the design spar's
   anti-drift fix — briefs/settings-ops-drawer-architecture.md §9).

   The module + tab keys mirror exactly what `layout-settings.ts`
   resolves and what the drawers' tab strips use. A `(module, tab)` with
   no mapping returns null — the caller shows its own fallback (the hub
   shows an "Open in Settings →" card for entries that live inside
   the big Operations screen rather than as a standalone section). */

import type { ReactNode } from "react";

import type { ModuleId } from "@/ui/chrome/layout-settings";
import { getLayoutModule } from "@/ui/chrome/layout-settings";
import type { SettingsArea } from "@/ui/settings/SETTINGS_INDEX";

/* ── Desk ── */
import { DeskStages } from "@/ui/settings/sections/DeskStages";
import { DeskChannels } from "@/ui/settings/sections/DeskChannels";
import { DeskVoice } from "@/ui/settings/sections/DeskVoice";
import { DeskContacts } from "@/ui/settings/sections/DeskContacts";
import { DeskOpps } from "@/ui/settings/sections/DeskOpps";
import { DeskTeam } from "@/ui/settings/sections/DeskTeam";
import { DeskDocTypes } from "@/ui/settings/sections/DeskDocTypes";
import dynamic from "next/dynamic";
/* Price Lists panel — always registered (the host wouldn't inline the build
   flag). The product-hide is enforced at RENDER time: settingsAccess hides the
   row from the Settings hub + drawers and searchIndex hides it from global
   search on any non-SPRKS host (priceListInternalEnabled). The API routes +
   weekly cron stay walled by serverInternalEnabled + requireBrOperator. */
const PriceLists = dynamic(() => import("@/ui/settings/sections/PriceLists").then((m) => m.PriceLists));
import { DeskAppointments } from "@/ui/settings/sections/DeskAppointments";
import { DeskTargets } from "@/ui/settings/sections/DeskTargets";
import { DeskRiskRules } from "@/ui/settings/sections/DeskRiskRules";
import { DeskBlockers } from "@/ui/settings/sections/DeskBlockers";
import { DeskDrafts } from "@/ui/settings/sections/DeskDrafts";
import { DeskInboxStatus } from "@/ui/settings/sections/DeskInboxStatus";
import { OrdersModes } from "@/ui/settings/sections/OrdersModes";

/* ── Carats ── */
import { CaratsShapes } from "@/ui/settings/sections/CaratsShapes";
import { CaratsStatuses } from "@/ui/settings/sections/CaratsStatuses";
import { CaratsStockIds } from "@/ui/settings/sections/CaratsStockIds";
import { CaratsColor } from "@/ui/settings/sections/CaratsColor";
import { CaratsClarity } from "@/ui/settings/sections/CaratsClarity";
import { CaratsLabs } from "@/ui/settings/sections/CaratsLabs";
import { CaratsGrades } from "@/ui/settings/sections/CaratsGrades";
import { CaratsBgm } from "@/ui/settings/sections/CaratsBgm";
import { CaratsSizes } from "@/ui/settings/sections/CaratsSizes";
import { CaratsQuality } from "@/ui/settings/sections/CaratsQuality";
import { CaratsFluorescence } from "@/ui/settings/sections/CaratsFluorescence";
import { CaratsProportions } from "@/ui/settings/sections/CaratsProportions";
import { CaratsLabOrigin } from "@/ui/settings/sections/CaratsLabOrigin";
import { CaratsWorkServices } from "@/ui/settings/sections/CaratsWorkServices";
import { CaratsCompanyTransfers } from "@/ui/settings/sections/CaratsCompanyTransfers";
import { CaratsAbbreviation } from "@/ui/settings/sections/CaratsAbbreviation";

/* ── Gems ── */
import { GemsSpecies } from "@/ui/settings/sections/GemsSpecies";
import { GemsTradeColours } from "@/ui/settings/sections/GemsTradeColours";
import { GemsOrigins } from "@/ui/settings/sections/GemsOrigins";
import { GemsTreatments } from "@/ui/settings/sections/GemsTreatments";
import { GemsLabs } from "@/ui/settings/sections/GemsLabs";
import { GemsStatuses } from "@/ui/settings/sections/GemsStatuses";
import { GemsTiers } from "@/ui/settings/sections/GemsTiers";
import { GemsIds } from "@/ui/settings/sections/GemsIds";
import { GemsClarity } from "@/ui/settings/sections/GemsClarity";
import { GemsAbbreviation } from "@/ui/settings/sections/GemsAbbreviation";

/* ── Jewels ── */
import { JewelsWorkflows } from "@/ui/settings/sections/JewelsWorkflows";
import { JewelsOperations } from "@/ui/settings/sections/JewelsOperations";
import { JewelsLanes } from "@/ui/settings/sections/JewelsLanes";
import { JewelsQc } from "@/ui/settings/sections/JewelsQc";
import { JewelsPricing } from "@/ui/settings/sections/JewelsPricing";
import { JewelsMetals } from "@/ui/settings/sections/JewelsMetals";
import { JewelsBrands } from "@/ui/settings/sections/JewelsBrands";
import { JewelsJobTypes } from "@/ui/settings/sections/JewelsJobTypes";

/* ── Documents ── */
import { DocumentsTypes } from "@/ui/settings/sections/DocumentsTypes";
import { DocumentsNumbering } from "@/ui/settings/sections/DocumentsNumbering";
import { DocumentsVat } from "@/ui/settings/sections/DocumentsVat";
import { DocumentsTemplates } from "@/ui/settings/sections/DocumentsTemplates";
import { DocumentsTerms } from "@/ui/settings/sections/DocumentsTerms";
import { DocumentsEntities } from "@/ui/settings/sections/DocumentsEntities";
import { DeskShipping } from "@/ui/settings/sections/DeskShipping";

/* ── Cockpit ── */
import { CockpitChannels } from "@/ui/settings/sections/CockpitChannels";
import { CockpitAlerts } from "@/ui/settings/sections/CockpitAlerts";
import { CockpitRecon } from "@/ui/settings/sections/CockpitRecon";
import { CockpitExports } from "@/ui/settings/sections/CockpitExports";
import { CockpitCurrency } from "@/ui/settings/sections/CockpitCurrency";

/* ── Auctions ── */
import { AuctionPremium, AuctionTerms, AuctionConsignor, AuctionBidSteps } from "@/ui/settings/sections/AuctionDefaults";

/* ── Entities ── */
import { EntityIdentity } from "@/ui/settings/sections/EntityIdentity";
import { EntityBank } from "@/ui/settings/sections/EntityBank";
import { EntityPricing } from "@/ui/settings/sections/EntityPricing";
import { EntityRfid } from "@/ui/settings/sections/EntityRfid";
import { EntitySites } from "@/ui/settings/sections/EntitySites";
import { EntityShopHours } from "@/ui/settings/sections/EntityShopHours";
import type { EntityId } from "@/ui/settings/drawers/EntityDrawer";

/* ── Admin config folded from the old admin (Operations) screen.
   These are the SAME components Operations.tsx renders — referenced here
   so the hub shows them as native panels, not an "Open in Settings"
   card. Added one Operations group per commit (briefs/
   settings-ops-drawer-architecture.md §10 Piece 1). ── */
import { RolesTab } from "@/ui/operations/RolesTab";
import { ServiceContactsTab } from "@/ui/operations/ServiceContactsTab";
import { WorkingCalendarsTab } from "@/ui/operations/WorkingCalendarsTab";
import { ApprovalThresholdsTab } from "@/ui/operations/ApprovalThresholdsTab";
import { EntitiesTab } from "@/ui/operations/EntitiesTab";
import { IntegrationsTab } from "@/ui/operations/IntegrationsTab";
import { AiCaptureRulesTab } from "@/ui/operations/AiCaptureRulesTab";
import { SystemStatusTab } from "@/ui/operations/SystemStatusTab";
import { AiHomeTab } from "@/ui/operations/AiHomeTab";
import { SenderFilingTab } from "@/ui/operations/SenderFilingTab";
import { NotificationRulesTab } from "@/ui/operations/NotificationRulesTab";
import { IconsTab } from "@/ui/operations/IconsTab";
import { RegionalDefaultsTab } from "@/ui/operations/RegionalDefaultsTab";
import { AppleContactsTab } from "@/ui/operations/AppleContactsTab";
import { ReturnPoliciesTab } from "@/ui/operations/ReturnPoliciesTab";
import { TrustTierPoliciesTab } from "@/ui/operations/TrustTierPoliciesTab";
import { MemoPoliciesTab } from "@/ui/operations/MemoPoliciesTab";
import { ServiceRateCardsTab } from "@/ui/operations/ServiceRateCardsTab";
import { ShippingPoliciesTab } from "@/ui/operations/ShippingPoliciesTab";
import { FraudRulesTab } from "@/ui/operations/FraudRulesTab";
import { BuyBackPoliciesTab } from "@/ui/operations/BuyBackPoliciesTab";
import { SalesDeskAvailabilityTab } from "@/ui/operations/SalesDeskAvailabilityTab";
import { ChartOfAccountsTab } from "@/ui/operations/ChartOfAccountsTab";
import { BankStatementSourcesTab } from "@/ui/operations/BankStatementSourcesTab";
import { PeriodProcessesTab } from "@/ui/operations/PeriodProcessesTab";
import { PeriodsTab } from "@/ui/operations/PeriodsTab";
import { PriceLadderTab } from "@/ui/operations/PriceLadderTab";
import { CertApiCostsTab } from "@/ui/operations/CertApiCostsTab";
import { DataResetTab } from "@/ui/operations/DataResetTab";
import { PayrollTab } from "@/ui/operations/PayrollTab";
import { RfidReadPointsTab } from "@/ui/operations/RfidReadPointsTab";
import { RfidTagsOperatorsTab } from "@/ui/operations/RfidTagsOperatorsTab";
import { RfidHardwareRulesTab } from "@/ui/operations/RfidHardwareRulesTab";
import { HistoryPage } from "@/ui/history/HistoryPage";
import { getCurrentUser } from "@/data/users";

/** Context the panel may need. `onClose` is forwarded to the few panels
    that take it (e.g. DeskVoice); the hub passes a no-op. `onOpenSetting`
    lets a panel jump to a sibling setting inside the hub (e.g. Integrations
    → Apple Contacts) instead of dead-clicking a cross-tab callback that
    only the Operations screen could honour. */
export type PanelCtx = {
  onClose?: () => void;
  onOpenSetting?: (screen: string, tab: string) => void;
  /** Section-level navigate (jump out to a screen). Forwarded to panels
      whose body deep-links into a section — e.g. Service Contacts' "Open
      in Desk → Contacts". Without it that button would dead-click in the
      hub (it does nothing in a context with no section navigate). */
  onNavigateSection?: (id: string, filter?: string) => void;
  /** Deep-link sub-id (a fraud / shipping rule id) to scroll-to + highlight
      in the panel — carried from a kind:operations,tab,subId deep-link (the
      Inquiry fraud banner). The panel calls onHighlightConsumed once it's
      applied so the highlight doesn't re-fire. */
  highlightId?: string;
  onHighlightConsumed?: () => void;
};
type PanelFn = (ctx: PanelCtx) => ReactNode;

/* Entity-section panels share one factory keyed by entity. Mirrors the
   EntityDrawer conditionals: no Pricing on GD, no Shop hours on BR/OJ. */
function entityPanels(entity: EntityId): Record<string, PanelFn> {
  return {
    /* Identity + Bank are read-only views of the entity-config record — the
       single edit source is the Entities register (operations/entities).
       Pass onClose so the "Edit in Entities →" link can dismiss the host
       dashboard ⚙ drawer before navigating. §7 (settings-ops-drawer-arch). */
    identity: (ctx) => <EntityIdentity entity={entity} onClose={ctx.onClose} />,
    bank: (ctx) => <EntityBank entity={entity} onClose={ctx.onClose} />,
    ...(entity !== "gd" ? { pricing: () => <EntityPricing entity={entity} /> } : {}),
    ...(entity === "oj" ? { sites: () => <EntitySites entity={entity} /> } : {}),
    ...(entity === "gd" ? { shop: () => <EntityShopHours entity={entity} /> } : {}),
    rfid: () => <EntityRfid entity={entity} />,
  };
}

/** module id → tab id → panel renderer. The single source for which
    component renders each setting. */
export const SETTINGS_PANELS: Record<ModuleId, Record<string, PanelFn>> = {
  desk: {
    stages: () => <DeskStages />,
    channels: () => <DeskChannels />,
    voice: (ctx) => <DeskVoice onClose={ctx.onClose ?? (() => {})} />,
    contacts: () => <DeskContacts />,
    matching: () => <DeskOpps />,
    team: () => <DeskTeam />,
    doctypes: () => <DeskDocTypes />,
    appts: () => <DeskAppointments />,
    targets: () => <DeskTargets />,
    risk: () => <DeskRiskRules />,
    blockers: () => <DeskBlockers />,
    drafts: () => <DeskDrafts />,
    status: () => <DeskInboxStatus />,
    orders: () => <OrdersModes />,
  },
  carats: {
    shapes: () => <CaratsShapes />,
    statuses: () => <CaratsStatuses />,
    "stock-ids": () => <CaratsStockIds />,
    color: () => <CaratsColor />,
    clarity: () => <CaratsClarity />,
    fluorescence: () => <CaratsFluorescence />,
    proportions: () => <CaratsProportions />,
    labs: () => <CaratsLabs />,
    grades: () => <CaratsGrades />,
    bgm: () => <CaratsBgm />,
    sizes: () => <CaratsSizes />,
    quality: () => <CaratsQuality />,
    "lab-origin": () => <CaratsLabOrigin />,
    "work-services": () => <CaratsWorkServices />,
    "company-transfers": () => <CaratsCompanyTransfers />,
    abbreviation: () => <CaratsAbbreviation />,
  },
  gems: {
    species: () => <GemsSpecies />,
    "trade-colours": () => <GemsTradeColours />,
    origins: () => <GemsOrigins />,
    treatments: () => <GemsTreatments />,
    labs: () => <GemsLabs />,
    clarity: () => <GemsClarity />,
    statuses: () => <GemsStatuses />,
    tiers: () => <GemsTiers />,
    ids: () => <GemsIds />,
    abbreviation: () => <GemsAbbreviation />,
  },
  jewels: {
    workflows: () => <JewelsWorkflows />,
    operations: () => <JewelsOperations />,
    lanes: () => <JewelsLanes />,
    qc: () => <JewelsQc />,
    pricing: () => <JewelsPricing />,
    "job-types": () => <JewelsJobTypes />,
    metals: () => <JewelsMetals />,
    brands: () => <JewelsBrands />,
  },
  documents: {
    types: () => <DocumentsTypes />,
    entities: () => <DocumentsEntities />,
    numbering: () => <DocumentsNumbering />,
    vat: () => <DocumentsVat />,
    templates: () => <DocumentsTemplates />,
    terms: () => <DocumentsTerms />,
    shipping: () => <DeskShipping />,
  },
  cockpit: {
    channels: () => <CockpitChannels />,
    alerts: () => <CockpitAlerts />,
    recon: () => <CockpitRecon />,
    exports: () => <CockpitExports />,
    currency: () => <CockpitCurrency />,
  },
  auctions: {
    premium: () => <AuctionPremium />,
    terms: () => <AuctionTerms />,
    consignor: () => <AuctionConsignor />,
    "bid-steps": () => <AuctionBidSteps />,
  },
  "entity-br": entityPanels("br"),
  "entity-oj": entityPanels("oj"),
  "entity-gd": entityPanels("gd"),
  /* Per-site storefront drawer is dynamic per site — not registry-area
     config, so it isn't routed through the resolver. */
  site: {},
};

/* Admin config that today lives as tabs inside the old admin
   (Operations) screen, exposed to the hub as native panels. Keyed by the
   Operations tab id — registry rows for these use screen "operations".
   These reference the SAME tab components Operations.tsx renders, so there
   is no duplicated UI: the hub is simply a second, registry-driven view of
   the one source. Folded one Operations GROUP per commit (briefs/
   settings-ops-drawer-architecture.md §10 Piece 1).

   A tab is folded here ONLY if its Operations render path has no gate
   stricter than canViewOperations. Payroll (gated by canRunPayroll,
   only-Ben) is deliberately NOT folded — it stays in Operations.tsx so the
   hub can't expose it to an admin who lacks payroll access. */
export const OPERATIONS_PANELS: Record<string, PanelFn> = {
  /* People */
  roles: () => <RolesTab />,
  "service-contacts": (ctx) => <ServiceContactsTab onNavigate={ctx.onNavigateSection} />,
  /* Work */
  "working-calendars": () => <WorkingCalendarsTab />,
  "approval-thresholds": () => <ApprovalThresholdsTab />,
  /* Systems */
  entities: () => <EntitiesTab />,
  integrations: (ctx) => (
    <IntegrationsTab onOpenContacts={() => ctx.onOpenSetting?.("operations", "apple-contacts")} />
  ),
  "apple-contacts": (ctx) => (
    <AppleContactsTab onOpenIntegrations={() => ctx.onOpenSetting?.("operations", "integrations")} />
  ),
  "ai-capture-rules": () => <AiCaptureRulesTab />,
  /* AI money home — the unified surface. Both old panel keys resolve to it so
     ai-budget / ai-agents deep-links keep working (briefs/ai-money-home-2026-07-13). */
  "ai-budget": () => <AiHomeTab />,
  /* Background AI dissolved into System status 2026-07-19 — it showed the same
     three lanes from the same source. Its old key still resolves here so any
     saved deep-link keeps working. */
  "system-status": (ctx) => (
    <SystemStatusTab
      onOpenIntegrations={() => ctx.onOpenSetting?.("operations", "integrations")}
      onOpenAgents={() => ctx.onOpenSetting?.("operations", "ai-agents")}
    />
  ),
  "ai-backlog": (ctx) => (
    <SystemStatusTab
      onOpenIntegrations={() => ctx.onOpenSetting?.("operations", "integrations")}
      onOpenAgents={() => ctx.onOpenSetting?.("operations", "ai-agents")}
    />
  ),
  "ai-agents": () => <AiHomeTab />,
  "sender-filing": () => <SenderFilingTab />,
  "notification-rules": () => <NotificationRulesTab />,
  icons: () => <IconsTab />,
  "regional-defaults": () => <RegionalDefaultsTab />,
  "price-lists": () => <PriceLists />,
  /* Policies */
  "return-policies": () => <ReturnPoliciesTab />,
  "memo-policies": () => <MemoPoliciesTab />,
  "buy-back-policies": () => <BuyBackPoliciesTab />,
  "service-rate-cards": () => <ServiceRateCardsTab />,
  "shipping-policies": (ctx) => (
    <ShippingPoliciesTab highlightRuleId={ctx.highlightId} onHighlightConsumed={ctx.onHighlightConsumed} />
  ),
  "trust-tier-policies": () => <TrustTierPoliciesTab />,
  "fraud-rules": (ctx) => (
    <FraudRulesTab highlightRuleId={ctx.highlightId} onHighlightConsumed={ctx.onHighlightConsumed} />
  ),
  "sales-desk-availability": () => <SalesDeskAvailabilityTab />,
  /* Records — accounting setup + data */
  "chart-of-accounts": () => <ChartOfAccountsTab />,
  "bank-statement-sources": () => <BankStatementSourcesTab />,
  "period-processes": () => <PeriodProcessesTab />,
  periods: () => <PeriodsTab />,
  "price-ladder": () => <PriceLadderTab />,
  "cert-api-costs": () => <CertApiCostsTab />,
  "data-reset": () => <DataResetTab />,
  /* People · Devices · Workspace — folded when the Settings screen was
     retired into the one Settings home (2026-06-21). Payroll is rendered
     behind a HARD canRunPayroll guard HERE too (defence-in-depth on top of
     canSeeHubEntry) so no caller — deep-link, Spotlight, restored state —
     can ever render it for a non-payroll user. */
  payroll: () =>
    getCurrentUser().canRunPayroll ? <PayrollTab /> : <PanelDenied label="Payroll" />,
  "rfid-readpoints": () => <RfidReadPointsTab />,
  "rfid-tags-operators": () => <RfidTagsOperatorsTab />,
  "rfid-hardware-rules": () => <RfidHardwareRulesTab />,
  history: () => <HistoryPage />,
};

/* Shown in place of a panel the current user may not see — the fail-closed
   leaf for the Payroll guard above. */
function PanelDenied({ label }: { label: string }) {
  return (
    <div className="max-w-md rounded-lg border border-amber-200 bg-amber-50/60 p-4">
      <div className="text-[12px] font-medium text-amber-800">{label} — restricted</div>
      <p className="text-[11px] text-amber-700/80 leading-relaxed mt-1.5">
        You don&apos;t have access to this setting. Ask an owner if you need it.
      </p>
    </div>
  );
}

/** Which front-door area a module's settings live under — the bridge
    that lets a per-screen ⚙ "open full settings →" land on the right area
    of the hub. Mirrors the area assignments in SETTINGS_INDEX. */
const MODULE_AREA: Record<ModuleId, SettingsArea | null> = {
  desk: "desk",
  carats: "stock",
  gems: "stock",
  jewels: "stock",
  auctions: "money",
  documents: "money",
  cockpit: "money",
  "entity-br": "admin",
  "entity-oj": "admin",
  "entity-gd": "admin",
  site: null,
};

/** The hub area for a screen, or null if the screen has no settings area
    (per-site storefronts). */
export function areaForScreen(screen: string): SettingsArea | null {
  const m = getLayoutModule(screen);
  return m ? MODULE_AREA[m] : null;
}

/** Render the panel for a (module, tab). Returns null if unmapped. */
export function renderSettingPanel(
  module: ModuleId | null,
  tab: string,
  ctx: PanelCtx = {},
): ReactNode {
  if (!module) return null;
  const fn = SETTINGS_PANELS[module]?.[tab];
  return fn ? fn(ctx) : null;
}

/** Convenience for the hub: resolve a registry entry's `screen` to its
    module first, then render. Returns null for settings that live inside
    the Operations screen (no module) — the hub shows its own fallback. */
export function resolvePanelForScreen(
  screen: string,
  tab: string,
  ctx: PanelCtx = {},
): ReactNode {
  /* Operations-screen settings have no layout module — they resolve
     through the dedicated admin map instead. Unmapped tabs return null so
     the hub can still show its "Open in Settings" fallback for any
     group not yet folded. */
  if (screen === "operations") {
    const fn = OPERATIONS_PANELS[tab];
    return fn ? fn(ctx) : null;
  }
  return renderSettingPanel(getLayoutModule(screen), tab, ctx);
}
