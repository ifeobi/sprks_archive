/**
 * KYC catalogue — the workspace-level lists behind the Contact-fields
 * settings panel (Settings → Value Lists → Contacts):
 *   · KYC Risk classes   (R1–R4 label / description / refresh cadence / tone)
 *   · KYC document types  (the catalogue a contact can upload via the portal)
 *
 * Same localStorage-override + custom-event pattern as contactTaxonomy.ts /
 * portalTemplates.ts: a seed baseline lives in code, edits persist to
 * localStorage and survive reload, and `resetKycCatalogueToSeed()` restores the
 * baseline. These are DISPLAY catalogues (labels + copy), decoupled from the
 * internal KycDocType / BvdRisk enums the compliance engine computes against —
 * editing them never changes the AML math, only what the operator sees and can
 * offer through the portal.
 */

"use client";

import { useEffect, useState } from "react";

/* Tone kept as a plain string union (not the UI PillTone) so this data module
   stays free of any ui/ import; the settings panel casts it at render. */
export type KycRiskTone = "green" | "orange" | "red" | "gray";

export interface KycRiskClass {
  /** Stable id — R1..R4 for the seed tiers, kebab for custom classes. */
  id: string;
  label: string;
  description: string;
  /** Refresh cadence copy, e.g. "24mo" / "12–18mo" / "N/A". */
  refresh: string;
  tone: KycRiskTone;
}

export interface KycDocTypeEntry {
  id: string;
  label: string;
}

/* ─── Seeds ───────────────────────────────────────────────────────────── */

export const SEED_KYC_RISK_CLASSES: KycRiskClass[] = [
  { id: "R1", label: "R1", description: "Standard · baseline docs + screening", refresh: "24mo", tone: "green" },
  { id: "R2", label: "R2", description: "Heightened · complex ownership / non-FTF", refresh: "12–18mo", tone: "orange" },
  { id: "R3", label: "R3", description: "High / EDD · PEP / adverse media / opaque UBO", refresh: "6–12mo", tone: "red" },
  { id: "R4", label: "R4", description: "Prohibited · sanctions match → no onboarding", refresh: "N/A", tone: "gray" },
];

export const SEED_KYC_DOC_TYPES: KycDocTypeEntry[] = [
  { id: "passport", label: "Passport" },
  { id: "national-id", label: "National ID" },
  { id: "company-registration", label: "Company Registration" },
  { id: "certificate-of-incorporation", label: "Certificate of Incorporation" },
  { id: "vat-certificate", label: "VAT Certificate" },
  { id: "bank-reference", label: "Bank Reference" },
  { id: "proof-of-address", label: "Proof of Address" },
  { id: "ubo-declaration", label: "UBO Declaration" },
  { id: "trade-references", label: "Trade References" },
  { id: "conflict-free-attestation", label: "Conflict-Free Attestation" },
  { id: "memo-tcs", label: "Memo T&Cs" },
  { id: "lbma-responsible-sourcing", label: "LBMA Responsible Sourcing" },
];

/* ─── Persistence layer (localStorage) ────────────────────────────────── */

const STORE_KEY = "sprks.kyc-catalogue.v1";
const EVENT = "sprks-kyc-catalogue-changed";

type Store = {
  riskClasses?: KycRiskClass[];
  docTypes?: KycDocTypeEntry[];
};

function readStore(): Store {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeStore(next: Store) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* swallow */
  }
}

/* ─── Non-hook readers ────────────────────────────────────────────────── */

export function getKycRiskClasses(): KycRiskClass[] {
  return readStore().riskClasses ?? SEED_KYC_RISK_CLASSES;
}

export function getKycDocTypes(): KycDocTypeEntry[] {
  return readStore().docTypes ?? SEED_KYC_DOC_TYPES;
}

/* ─── Writers ─────────────────────────────────────────────────────────── */

export function setKycRiskClasses(riskClasses: KycRiskClass[]) {
  writeStore({ ...readStore(), riskClasses });
}

export function setKycDocTypes(docTypes: KycDocTypeEntry[]) {
  writeStore({ ...readStore(), docTypes });
}

/** Drop all overrides → back to the seed baseline for both lists. */
export function resetKycCatalogueToSeed() {
  writeStore({});
}

/* ─── Hook readers (subscribe to localStorage changes) ────────────────── */

function useKycSlice<T>(read: () => T): T {
  const [val, setVal] = useState<T>(() => read());
  useEffect(() => {
    const handler = () => setVal(read());
    window.addEventListener(EVENT, handler);
    window.addEventListener("storage", handler);
    return () => {
      window.removeEventListener(EVENT, handler);
      window.removeEventListener("storage", handler);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return val;
}

export function useKycRiskClasses(): KycRiskClass[] {
  return useKycSlice(getKycRiskClasses);
}

export function useKycDocTypes(): KycDocTypeEntry[] {
  return useKycSlice(getKycDocTypes);
}
